import { BUBBLE } from "./bubble";
import { SCREEN, type Uniform } from "./gl";
import { clamp } from "./math";

/** 同时在场的薄片上限，和着色器里的数组长度一致 */
const MAX_SHEETS = 28;
/** 画面横竖各切成这么多格，每格先算好哪几片可能盖到它，像素只算这几片 */
const CELLS = 12;
const FOCAL = 2.4;

export type Rgb = [number, number, number];

/** 一片亚克力。所有薄片互相平行，由镜头整体转动 */
export interface Sheet {
  x: number;
  y: number;
  z: number;
  /** 大小 */
  s: number;
  /** 在自己平面里的转角 */
  r: number;
  /** 厚度 */
  h: number;
  alpha: number;
  /** 棱边亮度 */
  lum: number;
  c: Rgb;
  /** 染色深浅 */
  density: number;
  /** 磨砂：把后面的东西按距离模糊 */
  frost: number;
  /** 面上的反光 */
  shine: number;
  /** 刻在方片上的图案，见 ETCH；气泡不填 */
  etch?: number;
}

export interface Camera {
  yaw: number;
  pitch: number;
  roll: number;
  x: number;
  y: number;
  scale: number;
  /** 对焦的远近，8 是原点 */
  focus: number;
  aperture: number;
}

/* 刻在方片上的线条：x 是细线，y 是发亮的部分。1 封箱带 2 运送路线 3 退回 4 票据 5 工单 */
const ETCH = `
uniform float uE[MAX],uGo;
float seg2(vec2 p,vec2 a,vec2 b){vec2 e=b-a,v=p-a;return length(v-e*clamp(dot(v,e)/dot(e,e),0.,1.));}
float ln(float d,float t,float w){return smoothstep(t+w,t-w,d);}
float box2(vec2 p,vec2 b,float r){vec2 q=abs(p)-b+r;return min(max(q.x,q.y),0.)+length(max(q,0.))-r;}
vec2 etch(vec2 p,float id,float w){
  float a=0.,b=0.;
  if(id<1.5){
    a=max(ln(abs(abs(p.x)-.17),.006,w),.10*ln(abs(p.x),.17,w));
    a=max(a,ln(abs(box2(p-vec2(.46,-.52),vec2(.17,.11),.03)),.006,w));
  }else if(id<2.5){
    vec2 P[5]=vec2[5](vec2(-.52,-.50),vec2(-.52,.02),vec2(.02,.02),vec2(.02,.50),vec2(.52,.50));
    float d=9.,len=0.,go=uGo*2.08,done=9.;
    vec2 at=P[0];
    for(int i=0;i<4;i++){
      float l=distance(P[i],P[i+1]);
      d=min(d,seg2(p,P[i],P[i+1]));
      if(go>len){float f=min((go-len)/l,1.);vec2 e=mix(P[i],P[i+1],f);done=min(done,seg2(p,P[i],e));at=e;}
      len+=l;
    }
    a=.5*ln(d,.007,w);
    for(int i=0;i<5;i++)a=max(a,ln(abs(length(p-P[i])-.045),.007,w));
    b=max(ln(done,.013,w),ln(length(p-at),.055,w));
  }else if(id<3.5){
    float r=length(p),g=atan(p.x,p.y);
    float on=step(-2.35,g)*step(g,2.35);
    a=.45*ln(abs(r-.42),.007,w);
    b=ln(abs(r-.42),.014,w)*on*step(g,mix(-2.35,2.35,uGo));
    vec2 e=.42*vec2(sin(-2.35),cos(-2.35));
    a=max(a,max(ln(seg2(p,e,e+vec2(-.02,.17)),.013,w),ln(seg2(p,e,e+vec2(.17,-.02)),.013,w)));
    a=max(a,ln(seg2(p,vec2(0.),vec2(0.,.24)),.010,w));a=max(a,ln(seg2(p,vec2(0.),vec2(.15,-.06)),.010,w));
  }else if(id<4.5){
    float bot=-.52+.035*abs(fract(p.x*6.5)*2.-1.);
    float edge=max(max(abs(p.x)-.36,p.y-.52),bot-p.y);
    a=ln(abs(edge),.007,w);
    a=max(a,.8*max(ln(seg2(p,vec2(-.22,.32),vec2(.10,.32)),.009,w),max(ln(seg2(p,vec2(-.22,.16),vec2(.22,.16)),.009,w),ln(seg2(p,vec2(-.22,.0),vec2(.16,.0)),.009,w))));
    b=ln(seg2(p,vec2(-.22,-.26),vec2(mix(-.22,.22,uGo),-.26)),.018,w);
  }else{
    float d=box2(p,vec2(.56,.34),.06);
    d=max(d,.09-length(vec2(abs(p.x)-.56,p.y)));
    a=ln(abs(d),.007,w);
    a=max(a,.5*ln(abs(p.x+.24),.005,w)*step(abs(p.y),.26)*step(.5,fract(p.y*11.)));
    float k=min(uGo*1.6,1.);
    b=max(ln(seg2(p,vec2(-.02,.0),vec2(-.02,.0)+vec2(.10,-.11)*min(k*2.,1.)),.017,w),step(.5,k)*ln(seg2(p,vec2(.08,-.11),mix(vec2(.08,-.11),vec2(.32,.14),max(k*2.-1.,0.))),.017,w));
  }
  return vec2(a,b);
}`;

/** etched 画刻了线条的方片，否则画气泡 */
const sheetsFrag = (etched: boolean) => `#version 300 es
precision highp float;
precision highp int;
#define MAX ${MAX_SHEETS}
#define CELLS ${CELLS}
#define form ${etched ? "card" : "bubble"}
${SCREEN}
uniform mat3 uRot;
uniform vec3 uPos;
uniform float uScale,uDark,uTime,uFocus,uAperture,uDeep;
uniform uvec4 uTile[CELLS*CELLS/4];
uniform vec4 uA[MAX],uB[MAX],uC[MAX],uD[MAX];
uniform vec3 uBg,uHalo;
uniform vec4 uGlow,uShade;
uniform vec3 uShadeC;
uniform vec2 uAim,uLight,uFit;
out vec4 o;
const float FOCAL=${FOCAL};
${BUBBLE}
${etched ? ETCH : ""}
float card(vec2 p){vec2 q=abs(p)-vec2(.62);return min(max(q.x,q.y),0.)+length(max(q,0.))-.26;}
float strip(vec3 r,vec3 d,float c,float w){float x=(dot(r,d)-c)/w;return exp(-x*x);}

void main(){
  vec2 q=(2.*pixel()-uRes)/uRes.y;
  ivec2 cell=ivec2(clamp(vec2(q.x*uRes.y/uRes.x,q.y)*.5+.5,0.,.999)*float(CELLS));
  int at=cell.y*CELLS+cell.x;
  uint left=uTile[at>>2][at&3];
  q=vec2(q.x,q.y-uFit.y)/uFit.x+vec2(0.,uFit.y);
  vec3 rd=normalize(vec3(q,-FOCAL));
  vec3 lo=-(uPos*uRot)/uScale;
  vec3 ld=(rd*uRot)/uScale;
  float unit=2./(uRes.y*FOCAL*uScale*uFit.x);
  vec3 n=uRot*vec3(0.,0.,1.);
  float cosT=max(abs(dot(rd,n)),.12);

  vec2 g=(q-uGlow.xy)/vec2(uGlow.z,uGlow.z*.86);
  vec3 bg=mix(uBg,uHalo,exp(-dot(g,g)*1.6)*uGlow.w);
  if(uShade.w>0.){
    float sd=bubble((q-uShade.xy)/uShade.z);
    bg*=mix(vec3(1.),uShadeC,uShade.w*exp(-pow(max(sd+.35,0.)*1.55,1.4)));
  }

  vec3 col=vec3(0.),thr=vec3(1.);
  float frost=0.,frostZ=0.;
  float inv=1./ld.z,fine=.75*unit/cosT;
  vec2 slope=ld.xy*inv;
  float side=uDeep*length(slope);
  // 由近到远，每轮取出最低的一位。先用最少的几步判断够不够得着，绝大多数薄片到这里就跳过了
  for(;left!=0u;left&=left-1u){
    int i=(floatBitsToInt(float(left&(~left+1u)))>>23)-127;
    vec4 A=uA[i];
    float t=(A.z-lo.z)*inv;
    if(t<.05)continue;
    vec2 p=lo.xy+t*ld.xy-A.xy;
    float fuzz=t*fine+abs(t-uFocus)*uAperture+frost*max(frostZ-A.z,0.)*A.w;
    float reach=1.75*A.w+fuzz*2.5+side;
    if(dot(p,p)>reach*reach)continue;
    vec4 B=uB[i],C=uC[i],D=uD[i];
    float alpha=B.z,h=D.x,blur=fuzz/A.w;
    mat2 m=mat2(B.x,-B.y,B.y,B.x);
    vec2 pf=m*p/A.w,pb=m*(p-h*slope)/A.w;
    float sf=form(pf),end=form(pb),sb=end;
    if(h>.12)sb=min(sb,min(form(mix(pf,pb,.2)),min(form(mix(pf,pb,.4)),min(form(mix(pf,pb,.6)),form(mix(pf,pb,.8))))));
    if(min(sf,sb)>blur*2.+.03)continue;
    float cf=smoothstep(blur,-blur,sf),cb=smoothstep(blur,-blur,sb);
    float wallN=cb*(1.-cf),wallF=cf*(1.-smoothstep(blur,-blur,end));
    float soft=1./(1.+blur*26.);
    // 棱光按边缘朝向和光向的夹角分配：一段亮、一段暗，不是一圈灯管
    float lit=0.,back=0.,glint=0.;
    if(sf>-.34){
      vec2 h2=vec2(.006,0.);
      vec2 e=normalize(vec2(form(pf+h2.xy)-sf,form(pf+h2.yx)-sf)+1e-6);
      float a=dot(vec2(B.x*e.x-B.y*e.y,B.y*e.x+B.x*e.y),uLight);
      lit=pow(max(a,0.),1.6);back=pow(max(-a,0.),2.4);glint=pow(max(a,0.),18.);
    }
    float line=exp(-pow((sf+.006)/(.0065+blur*.8),2.))*soft;
    float bevel=smoothstep(-.055-blur,-.004,sf)*cf;
    float inner=exp(min(sf,0.)*4.2)*cf;
    vec3 tint=C.rgb;
    float lum=B.w;
    vec3 nn=normalize(n+vec3(sin(A.z*7.+1.3),cos(A.z*5.),0.)*.03);
    vec3 r=reflect(rd,nn);
    float fres=.045+.6*pow(1.-cosT,3.);
    float sheen=strip(r,normalize(vec3(.55,.8,.25)),.60+uAim.x*.22+sin(uTime*.23)*.05,.12)+.5*strip(r,normalize(vec3(-.8,.35,.5)),.42-uAim.y*.18,.09);
    float grad=clamp(.5+pf.y*.42-pf.x*.22,0.,1.);
    vec3 hot=mix(tint,vec3(1.,.93,.82),.34);

    vec3 eD=tint*lum*(cf*(.030+.085*grad)*D.z+inner*(.07+.24*back+.14*lit)+wallN*(.42+.75*lit+.25*grad)+wallF*(.16+.34*back))
      +hot*lum*(line*(.10+1.05*lit+.34*back)+bevel*(.05+.26*lit+.10*back)+line*glint*1.5)
      +vec3(1.,.93,.84)*sheen*fres*1.35*cf*(.4+.6*lum)*D.z;
    vec3 tD=mix(vec3(1.),mix(vec3(.86),tint,.30)*(1.-C.a),cf);
    tD=mix(tD,tint*.22,max(wallN,wallF*.5));
    tD*=1.-bevel*.22;

    vec3 abso=exp(-(1.-tint)*(1.6*C.a+.02));
    vec3 deep=mix(exp(-(1.-tint)*(4.2*C.a+.55)),tint*tint*1.1,min(C.a*.8,.8));
    vec3 eL=vec3(1.,.99,.97)*(line*(.10+.85*lit+.25*back)+bevel*(.04+.30*lit)+line*glint*.6+sheen*fres*2.6*cf)*D.z*min(lum,1.);
    vec3 tL=mix(vec3(1.),mix(abso,vec3(1.),.10*grad),cf);
    tL=mix(tL,deep,max(wallN,wallF*.6));
    tL*=mix(vec3(1.),deep,bevel*(.30+.45*back));
    vec3 emit=mix(eL,eD,uDark),trans=mix(tL,tD,uDark);
${etched ? `    if(uE[i]>.5&&cf>0.){
      vec2 m2=etch(pf,uE[i],blur*1.3+.0015)*cf;
      emit+=mix(vec3(0.),mix(tint,vec3(1.,.95,.88),.55)*m2.x*.85*lum+vec3(1.35,.95,.55)*m2.y*(.5+lum),uDark);
      trans*=mix((1.-vec3(.34,.56,.70)*m2.x)*(1.-vec3(.80,.88,.92)*m2.y),vec3(1.),uDark);
    }
` : ""}
    col+=thr*emit*alpha;
    thr*=mix(vec3(1.),trans,alpha);
    if(D.y>0.){
      frost=max(frost,D.y*cf*alpha);frostZ=A.z;
      // 前片像透镜：靠边的光线向内折。宽步长的中心差分在中脊处自然归零，尖角里不会裂开
      vec2 w=vec2(.085,0.);
      vec2 e=vec2(form(pf+w.xy)-form(pf-w.xy),form(pf+w.yx)-form(pf-w.yx))/.17;
      float lens=smoothstep(-.30,.02,sf)*cf;
      lo.xy-=vec2(B.x*e.x-B.y*e.y,B.y*e.x+B.x*e.y)*lens*lens*.26*alpha;
    }
    if(max(thr.r,max(thr.g,thr.b))<.01)break;
  }
  o=vec4(col+thr*bg,1.);
}`;

export const FRAG_SHEETS = sheetsFrag(false);
export const FRAG_ETCHED = sheetsFrag(true);

interface SheetsLight {
  dark: number;
  time: number;
  bg: Rgb;
  halo: Rgb;
  /** 背景暖光：位置、半径、强度 */
  glow: [number, number, number, number];
  /** 亮色版的彩色投影：位置、大小、强度 */
  shade: [number, number, number, number];
  shadeColor: Rgb;
  aim: [number, number];
}

const LIGHT: [number, number] = [-0.5, 0.866];

/** 整幅画面绕 (0, 第二项) 这一点缩小到第一项的大小。竖屏上文字多、画面能占的地方小时用 */
export type Fit = [number, number];
export const WHOLE: Fit = [1, 0];

/** 气泡和方片都在这个框里 */
const BOX = [[-1.01, -1.24], [1.01, -1.24], [1.01, 0.88], [-1.01, 0.88]];

/**
 * 每一格可能看得到哪几片，一片占一位。把每片正反两面的外框投到画面上，虚焦、磨砂和折射会让它越过外框，再放宽一圈。
 * 多记一片只是慢一点，漏记一片就会在格子边上切出一条直线。
 */
function tiles(list: Sheet[], cam: Camera, [zoom, pivot]: Fit, aspect: number): Uint32Array {
  const m = rotation(cam);
  const cells = new Uint32Array(CELLS * CELLS);
  const cell = (x: number) => clamp(Math.floor((x * 0.5 + 0.5) * CELLS), 0, CELLS - 1);
  // 前面有磨砂片时，后面的会被糊开（frost，按离它的距离算）、折开（bend）
  let frost = 0;
  let front = 0;
  let bend = 0;
  list.forEach((s, i) => {
    const [c, n] = [Math.cos(s.r) * s.s, Math.sin(s.r) * s.s];
    const corners = [s.z, s.z - s.h].flatMap((z) => BOX.map(([u, v]) => {
      const p = [s.x + c * u - n * v, s.y + n * u + c * v, z];
      return [cam.x, cam.y, -8].map((o, k) => o + (m[k] * p[0] + m[k + 3] * p[1] + m[k + 6] * p[2]) * cam.scale);
    }));
    const near = -Math.max(...corners.map((p) => p[2]));
    const defocus = Math.max(...corners.map((p) => Math.abs(Math.hypot(...p) - cam.focus))) * cam.aperture;
    const spread = (0.04 * s.s + 2 * (defocus + frost * Math.max(front - s.z, 0) * s.s) + bend) * cam.scale;
    const [xs, ys] = [0, 1].map((k) => corners.map((p) => (p[k] / -p[2]) * FOCAL));
    const pad = (spread / near) * FOCAL + 0.02;
    // 有一角到了镜头后面，外框没法投，整屏都算上
    const [l, r, b, t] = near < 0.3 ? [-9, 9, -9, 9] : [Math.min(...xs) - pad, Math.max(...xs) + pad, Math.min(...ys) - pad, Math.max(...ys) + pad];
    const [left, right] = [l, r].map((x) => cell((x * zoom) / aspect));
    const [low, high] = [b, t].map((y) => cell((y - pivot) * zoom + pivot));
    for (let y = low; y <= high; y++) for (let x = left; x <= right; x++) cells[y * CELLS + x] |= 1 << i;
    if (s.frost > 0) {
      if (!frost) front = s.z;
      frost = Math.max(frost, s.frost * s.alpha);
      bend += 0.26 * s.alpha;
    }
  });
  return cells;
}

/** 由近到远排好薄片，打包成着色器参数。aspect 是画面的宽高比 */
export function sheetUniforms(sheets: Sheet[], cam: Camera, light: SheetsLight, fit: Fit, aspect: number): Record<string, Uniform> {
  const list = sheets.filter((x) => x.alpha > 0.003).sort((a, b) => b.z - a.z).slice(0, MAX_SHEETS);
  const pack = () => new Float32Array(MAX_SHEETS * 4);
  const [A, B, C, D] = [pack(), pack(), pack(), pack()];
  const E = new Float32Array(MAX_SHEETS);
  list.forEach((x, i) => {
    A.set([x.x, x.y, x.z, x.s], i * 4);
    B.set([Math.cos(x.r), Math.sin(x.r), x.alpha, x.lum], i * 4);
    C.set([...x.c, x.density], i * 4);
    D.set([x.h, x.frost, x.shine, 0], i * 4);
    E[i] = x.etch ?? 0;
  });
  return {
    uTile: tiles(list, cam, fit, aspect),
    uDeep: Math.max(0, ...list.map((x) => x.h)),
    uA: A,
    uB: B,
    uC: C,
    uD: D,
    uE: E,
    uRot: rotation(cam),
    uPos: [cam.x, cam.y, -8],
    uScale: cam.scale,
    uFocus: cam.focus,
    uAperture: cam.aperture,
    uDark: light.dark,
    uTime: light.time,
    uBg: light.bg,
    uHalo: light.halo,
    uGlow: light.glow,
    uShade: light.shade,
    uShadeC: light.shadeColor,
    uAim: light.aim,
    uLight: LIGHT,
    uFit: fit,
  };
}

/** 先滚转、再俯仰、后偏航；列主序 */
export function rotation({ yaw, pitch, roll }: Pick<Camera, "yaw" | "pitch" | "roll">): number[] {
  const [cy, sy, cx, sx, cz, sz] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch), Math.cos(roll), Math.sin(roll)];
  return [
    cy * cz + sy * sx * sz, cx * sz, -sy * cz + cy * sx * sz,
    -cy * sz + sy * sx * cz, cx * cz, sy * sz + cy * sx * cz,
    sy * cx, -sx, cy * cx,
  ];
}
