import { BUBBLE } from "./bubble";
import { SCREEN, type Shot } from "./gl";
import { clamp, hex } from "./math";

/**
 * 记录：气泡一圈圈往外长，像年轮。每一圈是一次操作，亮的弧段是有人动过的地方；
 * 指针经过时，圈线像水面一样荡开。
 */
const FRAG = `#version 300 es
precision highp float;
${SCREEN}
uniform vec2 uAt,uTouch;
uniform float uSize,uTime,uDark,uGrow,uHeat,uSoft;
uniform vec3 uBg,uInk,uHot,uHalo;
uniform vec4 uMark[5];
out vec4 o;
${BUBBLE}
float hash1(float n){return fract(sin(n*91.345)*47453.5453);}
float wave(float a,float i){return .5+.5*sin(a*(1.+floor(hash1(i)*3.))+hash1(i+9.)*6.283+uTime*(.10+.22*hash1(i+3.))*(hash1(i+5.)>.5?1.:-1.));}
/* 外圈用：气泡身子和尖角的距离柔和相接，圈线越往外越圆，凹处不留折痕 */
float around(vec2 p){
  vec2 q=abs(p)-vec2(.4,.1667);
  float a=min(max(q.x,q.y),0.)+length(max(q,0.))-.6,b=seg(p,TC,vec2(-.45,-.45))-TR,k=.9;
  float h=max(k-abs(a-b),0.)/k;
  return min(a,b)-h*h*h*k/6.;
}
void main(){
  vec2 q=(2.*pixel()-uRes)/uRes.y;
  vec2 p=(q-uAt)/uSize;
  float d=bubble(p),w=2./(uRes.y*uSize);
  float m=length(q-uTouch);
  float r=mix(d,around(p)+.02,smoothstep(.02,.5,d))+uHeat*.045*sin(m*21.-uTime*5.)*exp(-m*3.2);
  float gap=.105;
  float i=floor(r/gap+.5),e=abs(r-i*gap);
  float a=atan(p.y+.1,p.x);
  // 越往外越疏淡；长到哪一圈由滚动决定
  float reach=uGrow*34.;
  float born=smoothstep(i-1.5,i+1.,reach);
  float lit=pow(wave(a,i),5.)*(.35+.65*hash1(i+21.));
  float fall=exp(-max(d,0.)*.42);
  float width=.0042+.0034*lit;
  float line=smoothstep(width+w*1.2,width-w*.6,e)*step(.5,i)*born*fall;
  vec3 bg=mix(uBg,uHalo,exp(-max(d,0.)*1.05)*.9);
  vec3 tone=mix(uInk,uHot,clamp(lit*1.5+exp(-i*.16)*.55,0.,1.));
  vec3 col;
  if(uDark>.5)col=bg+tone*line*(.16+1.25*lit+.35*exp(-i*.22));
  else col=mix(bg,tone,line*(.26+.74*clamp(lit+.5*exp(-i*.22),0.,1.)));
  // 节点：这一圈上发生过的一件事
  for(int k=0;k<5;k++){
    vec4 M=uMark[k];
    float n=length(q-M.xy);
    float dotted=smoothstep(.0105,.0075,n)*M.z,halo=smoothstep(.0245,.0225,n)*smoothstep(.0195,.0215,n)*M.z;
    vec3 c=uDark>.5?vec3(1.5,1.2,.85):uHot*.92;
    col=mix(col,c,max(dotted,halo*.8));
    col+=(uDark>.5?1.:0.)*uHot*exp(-n*26.)*.35*M.z;
  }
  // 中间那只气泡
  float body=smoothstep(w,-w,d);
  vec3 face=mix(mix(uBg*.7+uHalo*.45,uHot*.34+uBg*.55,smoothstep(.9,-1.2,p.y)),uInk,uDark>.5?0.:1.);
  float rim=exp(-pow((d+.012)/.012,2.));
  vec2 h=vec2(.006,0.);
  vec2 g=normalize(vec2(bubble(p+h.xy)-d,bubble(p+h.yx)-d)+1e-5);
  float up=max(dot(g,normalize(vec2(-.5,.866))),0.);
  face+=vec3(1.,.93,.82)*rim*(uDark>.5?(.25+1.2*up*up):(.06+.40*up*up));
  col=mix(col,face,body);
  col=mix(col,uBg,uSoft*smoothstep(.25,-1.05,q.x*uRes.y/uRes.x)*.82*(1.-body));
  o=vec4(col,1.);
}`;

export interface RingsState {
  w: number;
  h: number;
  dark: boolean;
  time: number;
  /** 指针，画面坐标：y 半屏为 1，向上为正 */
  touch: [number, number];
  /** 指针荡起的水纹强度 */
  heat: number;
  /** 圈线长出来的程度，0 到 1 */
  grow: number;
  /** 五个节点亮起的程度 */
  marks: number[];
}

/* 节点落在哪个方向、第几圈 */
const MARKS: { angle: number; ring: number }[] = [
  { angle: 2.62, ring: 3 },
  { angle: 1.98, ring: 6 },
  { angle: 0.98, ring: 5 },
  { angle: 0.12, ring: 4 },
  { angle: -0.62, ring: 7 },
];

function frame(w: number, h: number): { at: [number, number]; size: number } {
  const aspect = w / h;
  return aspect < 1 ? { at: [0, 0.36], size: 0.23 } : { at: [aspect * 0.36, 0.04], size: 0.36 };
}
/* 圆角矩形那部分的距离，节点都避开尖角，不需要整只气泡 */
const box = (x: number, y: number) => {
  const [qx, qy] = [Math.abs(x) - 0.4, Math.abs(y) - 0.1667];
  return Math.min(Math.max(qx, qy), 0) + Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) - 0.6;
};

/** 五个节点的位置，画面坐标 */
function points(w: number, h: number): [number, number][] {
  const { at, size } = frame(w, h);
  return MARKS.map(({ angle, ring }) => {
    const [dx, dy] = [Math.cos(angle), Math.sin(angle)];
    let [lo, hi] = [0, 6];
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (box(dx * mid, dy * mid) < ring * 0.105) lo = mid;
      else hi = mid;
    }
    return [at[0] + dx * lo * size, at[1] + dy * lo * size];
  });
}
export const ringAnchors = (w: number, h: number): [number, number][] => points(w, h).map(([x, y]) => [w / 2 + (x * h) / 2, h / 2 - (y * h) / 2]);

export function ringsShot(s: RingsState): Shot {
  const { at, size } = frame(s.w, s.h);
  const marks = new Float32Array(20);
  points(s.w, s.h).forEach(([x, y], i) => marks.set([x, y, clamp(s.marks[i] ?? 0), 0], i * 4));
  const dark = s.dark;
  return {
    frag: FRAG,
    bloom: dark ? 0.2 : 0,
    cut: 0.6,
    knee: dark ? 0.82 : 1,
    grain: dark ? 0.02 : 0.008,
    seed: (s.time % 1) * 61,
    uniforms: {
      uAt: at,
      uSize: size,
      uTouch: s.touch,
      uHeat: s.heat,
      uTime: s.time,
      uDark: dark ? 1 : 0,
      uGrow: s.grow,
      uSoft: s.w > s.h ? 1 : 0,
      uBg: hex(dark ? "#191410" : "#FFFCF8"),
      uInk: hex(dark ? "#8A5A3A" : "#4A3022"),
      uHot: hex(dark ? "#FFA748" : "#F2762A"),
      uHalo: hex(dark ? "#4A2411" : "#FFE6CF"),
      uMark: marks,
    },
  };
}
