import { BUBBLE } from "./bubble";
import { SCREEN, type Shot } from "./gl";
import { clamp, hex, lerp } from "./math";

/**
 * 出处：一整面资料文字，气泡是一只发光的透镜。照到的地方字变清楚，透过玻璃的字被放大，边缘折出一点彩边；
 * 照过的依据留着光。文字先在二维画布上排好，再当贴图用。
 */
const FRAG = `#version 300 es
precision highp float;
${SCREEN}
uniform vec2 uView,uAt,uWall;
uniform float uSize,uTurn,uShiftY,uOn,uVeil;
uniform vec4 uKey[3];
uniform vec3 uFound,uBg,uInk,uGlow;
uniform sampler2D uText;
out vec4 o;
${BUBBLE}
mat2 rot(float a){float c=cos(a),s=sin(a);return mat2(c,s,-s,c);}
/* px 是以左上角为原点的画面坐标；返回字的浓度 */
float ink(vec2 px,float lod){
  vec2 u=vec2(px.x,px.y+uShiftY)/uWall;
  if(u.y<0.||u.y>1.)return 0.;
  return textureLod(uText,vec2(u.x,1.-u.y),lod).r;
}
float found(vec2 px){
  vec2 q=vec2(px.x,px.y+uShiftY);
  float f=0.;
  for(int i=0;i<3;i++){vec4 k=uKey[i];float in_=step(k.x,q.x)*step(q.x,k.z)*step(k.y,q.y)*step(q.y,k.w);f=max(f,in_*uFound[i]);}
  return f;
}
void main(){
  float k=uView.x/uRes.x;
  vec2 px=vec2(pixel().x,uRes.y-pixel().y)*k;
  vec2 p=(px-uAt)/uSize;p.y=-p.y;p=rot(uTurn)*p;
  float d=bubble(p),w=k*1.2/uSize;
  float body=smoothstep(w,-w,d);

  // 气泡外面：字暗着，越靠近灯越亮
  float near=exp(-max(d,0.)*1.9),far=exp(-max(d,0.)*.62);
  // 正文那一侧的字隐去：横屏在左，竖屏在下
  float veil=uVeil>.5?smoothstep(0.,1.,px.x/uView.x*2.4-.62):smoothstep(.54,.36,px.y/uView.y);
  float level=(.055+.12*far+.42*near)*uOn;
  float f=found(px)*max(veil,uVeil);
  float t=ink(px,0.);
  vec3 col=uBg+uGlow*(.10*far+.16*near)*uOn;
  col+=uInk*t*level*mix(veil,1.,f)*(1.-body);
  col=mix(col,vec3(1.,.90,.74),t*f*.92*(1.-body));

  if(body>0.){
    // 高度场的法线：边上陡、中间平
    vec2 h=vec2(.02,0.);
    vec2 e=vec2(bubble(p+h.xy)-bubble(p-h.xy),bubble(p+h.yx)-bubble(p-h.yx))/.04;
    float rim=smoothstep(-.34,.0,d);
    vec2 bend=(rot(-uTurn)*e)*rim*rim;bend.y=-bend.y;
    vec2 c=uAt+(px-uAt)*.72;
    vec3 seen;
    float lod=rim*1.2;
    for(int i=0;i<3;i++){
      vec2 s=c-bend*uSize*(.30+.045*float(i));
      seen[i]=ink(s,lod)*(1.+.35*found(s));
    }
    float core=smoothstep(.02,.7,-d);
    vec3 glass=uBg*.6+uGlow*(.20+.20*core+.10*p.y);
    glass+=mix(uInk,vec3(1.),.4)*min(seen,1.4)*mix(.98,.5,rim);
    // 棱边：上沿一道亮光，下沿收一道暖光
    vec2 up=normalize(vec2(-.5,.866));
    float a=dot(normalize(e+1e-5),up);
    float line=exp(-pow((d+.012)/.011,2.)),bevel=smoothstep(-.10,-.01,d);
    glass+=vec3(1.,.95,.88)*(line*(.35+1.6*pow(max(a,0.),2.)+.5*pow(max(-a,0.),2.))+bevel*(.07+.34*pow(max(a,0.),3.)));
    glass+=uGlow*bevel*pow(max(-a,0.),2.)*.7;
    glass+=vec3(1.,.96,.9)*.10*smoothstep(.10,.0,abs(d+.17))*pow(max(a,0.),4.);
    col=mix(col,glass,body*uOn);
  }
  o=vec4(col,1.);
}`;

export interface LensWall {
  canvas: HTMLCanvasElement & { version?: number };
  /** 贴图对应的画面宽高（CSS 像素） */
  w: number;
  h: number;
  /** 三条依据在墙上的位置：左、上、右、下 */
  keys: [number, number, number, number][];
}

export interface LensState {
  w: number;
  h: number;
  time: number;
  /** 透镜中心，CSS 像素，左上角为原点 */
  at: [number, number];
  size: number;
  shiftY: number;
  found: [number, number, number];
  /** 亮起来的程度 */
  on: number;
  turn: number;
  wall: LensWall;
}

export function lensShot(s: LensState): Shot {
  return {
    frag: FRAG,
    bloom: 0.26,
    cut: 0.8,
    knee: 0.82,
    grain: 0.02,
    seed: (s.time % 1) * 61,
    textures: { uText: s.wall.canvas },
    uniforms: {
      uView: [s.w, s.h],
      uWall: [s.wall.w, s.wall.h],
      uAt: s.at,
      uSize: s.size,
      uTurn: s.turn,
      uShiftY: s.shiftY,
      uOn: s.on,
      uVeil: s.w > s.h ? 1 : 0,
      uKey: new Float32Array(s.wall.keys.flat()),
      uFound: s.found,
      uBg: hex("#0E0A08"),
      uInk: hex("#FFF1E0"),
      uGlow: hex("#FF8A2E"),
    },
  };
}

/** 一条资料：key 是三条依据之一的序号 */
export interface WallEntry {
  text: string;
  strong?: boolean;
  key?: 0 | 1 | 2;
}

/**
 * 把资料排成一整面墙。三条依据钉在 spots 给的位置（占墙宽、墙高的几分之几），其余文字绕着它们从左到右填满。
 * 同一条资料换行时整段继续，墙边不留缺口。
 */
export function buildWall(entries: WallEntry[], w: number, h: number, dpr: number, font: string, spots: { x: number; y: number }[]): LensWall {
  const canvas: LensWall["canvas"] = document.createElement("canvas");
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const g = canvas.getContext("2d");
  const keys: LensWall["keys"] = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
  if (!g) return { canvas, w, h, keys };
  g.scale(dpr, dpr);
  g.fillStyle = "#000";
  g.fillRect(0, 0, w, h);
  g.fillStyle = "#fff";
  g.textBaseline = "middle";
  const size = clamp(w / 76, 15, 21);
  const line = size * 2.05;
  const face = (strong?: boolean) => `${strong ? 600 : 400} ${size}px ${font}`;
  const rows = Math.ceil(h / line);
  const plain = entries.filter((x) => x.key === undefined);
  let next = 0;
  for (let row = 0; row < rows; row++) {
    const y = (row + 0.5) * line;
    // 这一行里固定的依据
    const held = spots.flatMap((spot, i) => {
      const entry = Math.floor(spot.y * rows) === row ? entries.find((x) => x.key === i) : undefined;
      if (!entry) return [];
      g.font = face(true);
      const width = g.measureText(entry.text).width;
      const x = lerp(0, w - width, spot.x);
      g.fillText(entry.text, x, y);
      keys[i] = [x - 4, y - line / 2, x + width + 4, y + line / 2];
      return [[x - size * 1.2, x + width + size * 1.2] as const];
    });
    let x = -((row * 137) % 260);
    while (x < w) {
      const entry = plain[next++ % plain.length];
      g.font = face(entry.strong);
      const width = g.measureText(entry.text).width;
      const hit = held.find(([a, b]) => x + width > a && x < b);
      if (hit) {
        // 碰到依据就在它前面截断，从它后面接着排
        g.save();
        g.beginPath();
        g.rect(x, y - line / 2, hit[0] - x, line);
        g.clip();
        g.fillText(entry.text, x, y);
        g.restore();
        x = hit[1];
        continue;
      }
      g.fillText(entry.text, x, y);
      x += width + size * 1.5;
    }
  }
  return { canvas, w, h, keys };
}
