import { BUBBLE } from "./bubble";
import { SCREEN, type Shot } from "./gl";
import { blend, clamp, hex, lerp, smooth } from "./math";
import type { Fit, Rgb } from "./sheets";

/**
 * 一张台面、一面墙、一两只厚玻璃气泡，演从傍晚到天亮。
 * 入夜：太阳西斜，把气泡的橙色影子越拉越长；天黑以后它自己亮起来，成了一盏灯。
 * 天亮：第二只气泡走近，两只连到一起，光从左边流到右边，天边跟着亮。
 * 气泡本体用步进求交，台面上的影子、灯光和倒影都是解析算的，没有噪点。
 */
const room = (pair: boolean) => `#version 300 es
precision highp float;
${pair ? "#define PAIR" : ""}
${SCREEN}
uniform vec2 uShift,uFit;
uniform vec3 uEye,uSun,uSunC,uSky,uRim,uFloor,uAmb,uTint;
uniform mat3 uCam;
uniform float uFocal,uLamp,uTurn,uDusk,uClear,uStain,uGather;
uniform vec2 uFall;   // 天色从天边往上收得多快，太阳的光晕收得多紧
uniform vec2 uMilk;   // 玻璃的透亮程度：平时，太阳转到身后时再加
uniform vec4 uPair;   // 左右两只的位置、左右的亮度
out vec4 o;
${BUBBLE}
const float H=.21,R=.085,LIFT=1.33;
mat2 spin(float a){float c=cos(a),s=sin(a);return mat2(c,-s,s,c);}
#ifdef PAIR
/* 两只气泡面对面，靠近时边缘像水滴一样连到一起 */
float shape(vec2 p){
  float a=bubble(p-vec2(uPair.x,0.)),b=bubble(vec2(uPair.y-p.x,p.y)),k=.42;
  float h=max(k-abs(a-b),0.)/k;
  return min(a,b)-h*h*h*k/6.;
}
float lampAt(vec2 p){float m=(uPair.x+uPair.y)*.5;return mix(uPair.z,uPair.w,smoothstep(-.9,.9,p.x-m));}
#else
float shape(vec2 p){return bubble(p);}
float lampAt(vec2 p){return uLamp;}
#endif
float solid(vec3 p){vec2 w=vec2(shape(p.xy)+R,abs(p.z)-H+R);return min(max(w.x,w.y),0.)+length(max(w,0.))-R;}
vec3 toBubble(vec3 p){p.y-=LIFT;p.xz=spin(uTurn)*p.xz;return p;}
vec3 dirIn(vec3 d){d.xz=spin(uTurn)*d.xz;return d;}
vec3 dirOut(vec3 d){d.xz=spin(-uTurn)*d.xz;return d;}

/* 从 p 朝 d 看过去，光线穿过气泡中面的位置：xy 是平面坐标，z 是距离 */
vec3 through(vec3 p,vec3 d){vec3 a=toBubble(p),b=dirIn(d);float t=-a.z/(abs(b.z)<1e-3?1e-3:b.z);return vec3(a.xy+b.xy*t,t);}

vec3 wall(vec3 d){
  float up=max(d.y,0.);
  vec3 c=mix(uRim,uSky,1.-exp(-up*uFall.x));
  vec2 s=vec2(atan(d.x,-d.z)-atan(uSun.x,-uSun.z),d.y-max(uSun.y,0.)*.55)*uFall.y;
  c=1.-(1.-min(c,1.))*exp(-uSunC*uDusk*(.55*exp(-dot(s,s)*2.6)+.8*exp(-dot(s,s)*14.)));
  // 灯在背后的空气里化开
#ifdef PAIR
  for(int i=0;i<2;i++){
    vec3 e=normalize(vec3(i==0?uPair.x:uPair.y,LIFT,0.)-uEye);
    float a=acos(clamp(dot(d,e),-1.,1.));
    c+=uTint*(i==0?uPair.z:uPair.w)*uClear*(.26*exp(-a*4.6)+.05*exp(-a*1.7));
  }
#else
  vec3 e=normalize(vec3(0.,LIFT,0.)-uEye);
  float a=acos(clamp(dot(d,e),-1.,1.));
  c+=uTint*uLamp*(.26*exp(-a*4.2)+.07*exp(-a*1.5));
#endif
  return c;
}

vec3 ground(vec3 p,vec3 d,float dist){
  vec3 light=uAmb;
  // 太阳穿过彩色玻璃：影子是橙色的，边缘有一圈聚拢的亮线
  if(uSun.y>0.){
    vec3 q=through(p,uSun);
    float edge=.012+q.z*.030,s=shape(q.xy)+.02;
    float in_=q.z>0.?smoothstep(edge,-edge,s):0.;
    float ring=q.z>0.?exp(-pow((s+edge*1.2)/(.035+edge*.8),2.))/(1.+q.z*.25):0.;
    light+=uSunC*(max(uSun.y,.05)*mix(vec3(1.),mix(vec3(1.),uTint,uStain)*uClear,in_)+uTint*(ring*uGather+in_*.10)*min(1.,uSun.y*4.));
  }
  // 灯把台面照亮一圈
  float lit=0.;
#ifdef PAIR
  for(int i=0;i<6;i++){
    vec3 s=vec3((i<3?uPair.x:uPair.y)+float(i%3-1)*.55,LIFT+.1,0.);
    vec3 v=s-p;float r2=dot(v,v);
    lit+=(i<3?uPair.z:uPair.w)*v.y/(r2*sqrt(r2)+.25)*1.6;
  }
  light+=uTint*lit*.62;
#else
  for(int i=0;i<5;i++){
    vec3 s=vec3(float(i-2)*.36,LIFT-.25+.42*float((i*2)%3),0.);s.xz=spin(-uTurn)*s.xz;
    vec3 v=s-p;float r2=dot(v,v);
    lit+=v.y/(r2*sqrt(r2)+.25);
  }
  light+=uTint*uLamp*lit*.62;
#endif
  vec3 c=uFloor*light;
  // 倒影：台面抛过光，越远越糊
  vec3 rr=reflect(d,vec3(0.,1.,0.));
  vec3 q=through(p,rr);
  if(q.z>0.){
    float blur=.015+q.z*.085;
    float in_=smoothstep(blur,-blur,shape(q.xy));
    float f=.05+.55*pow(1.-max(rr.y,0.),3.);
    float lamp=lampAt(q.xy);
    vec3 seen=mix(uTint*(uAmb*.8+uSunC*.35),uTint*1.35+.2,lamp);
    c=mix(c,seen,in_*f*(.55+.45*lamp)/(1.+q.z*.22));
  }
  // 尖角下面的接触暗影
#ifdef PAIR
  vec2 fa=p.xz-vec2(uPair.x-.93,0.),fb=p.xz-vec2(uPair.y+.93,0.);
  c*=1.-.36*(exp(-dot(fa,fa)*9.)*(1.-uPair.z*.8)+exp(-dot(fb,fb)*9.)*(1.-uPair.w*.8));
#else
  vec2 foot=spin(-uTurn)*vec2(-.93,0.);
  c*=1.-.36*exp(-dot(p.xz-foot,p.xz-foot)*9.)*(1.-uLamp*.8);
#endif
  return mix(c,wall(vec3(d.x,0.,d.z)),1.-exp(-max(dist-3.6,0.)*.24));
}

vec3 world(vec3 e,vec3 d){
  if(d.y>=-1e-4)return wall(d);
  float t=-e.y/d.y;
  return ground(e+d*t,d,t);
}

vec3 bubbleColor(vec3 p,vec3 d,vec3 behind){
  vec2 h=vec2(.004,0.);
  float s0=solid(p);
  vec3 n=normalize(vec3(solid(p+h.xyy),solid(p+h.yxy),solid(p+h.yyx))-s0);
  vec3 ld=dirIn(d);
  float ndv=max(dot(n,-ld),0.);
  float inside=-shape(p.xy),lamp=lampAt(p.xy);
  float face=smoothstep(.0,.11,inside);
  // 视线折进玻璃再从背面出来：背面的轮廓错开一点，看得出厚度
  vec3 t=refract(ld,n,.74);
  vec2 exit_=p.xy+t.xy*(2.*H/max(abs(t.z),.25));
  float out_=-shape(exit_),backFace=smoothstep(-.02,.10,out_);
  float path=mix(3.4,mix(2.4,1.,backFace),face);
  vec3 w=dirOut(n),r=reflect(d,w);
  // 磨砂玻璃把背光散开，太阳转到身后时整片透亮
  float ahead=max(dot(d,normalize(uSun+vec3(0.,.12,0.))),0.);
  vec3 scatter=uSunC*uTint*(uMilk.x+uMilk.y*pow(ahead,5.))*step(-.05,uSun.y);
#ifdef PAIR
  scatter*=.35;
#endif
#ifdef PAIR
  behind*=.74;
#endif
  vec3 c=behind*exp(-(1.-uTint)*path*.95)*mix(.86,1.,face*backFace)+scatter*mix(.6,1.,face);
  float f=.04+.96*pow(1.-ndv,5.);
  float strip=smoothstep(.72,.95,r.y)*smoothstep(1.05,.5,abs(r.x));
  float window=smoothstep(.16,.20,r.y)*smoothstep(.70,.64,r.y)*smoothstep(-.98,-.92,r.x)*smoothstep(-.40,-.46,r.x);
  vec3 soft=uSunC*.9+uAmb*1.3;
  c=c*(1.-f)+soft*(strip*(f*1.5+.10)+window*(f*1.2+.035)+f*.18);
  // 迎光的倒角亮，背光一侧聚起一道光
  float lift=max(dot(w,normalize(uSun+vec3(0.,.35,.25))),0.);
  c+=uSunC*(1.-face)*(pow(lift,3.)*.55+pow(max(dot(-w,uSun),0.),2.)*.40*uTint);
  // 点亮：中间近白，往边上过渡到橙；棱边再亮一线
  float core=smoothstep(-.06,.66,inside)*(1.-.30*smoothstep(-.5,.95,p.y));
  vec3 glow=mix(uTint*vec3(1.05,.78,.55),vec3(1.62,1.14,.70),core)*mix(.66,1.,face*mix(.80,1.,backFace));
  glow+=vec3(1.3,.86,.46)*exp(-pow((inside-.035)/.030,2.))*.30;
  glow*=.92+.10*w.y;
  return mix(c,glow+soft*f*.5+vec3(.9,.8,.7)*strip*.05,lamp);
}

void main(){
  vec2 q=(2.*pixel()-uRes)/uRes.y;
  q=vec2(q.x,q.y-uFit.y)/uFit.x+vec2(0.,uFit.y)-uShift;
  vec3 d=normalize(uCam*vec3(q,-uFocal));
  float cone=1.4/(uRes.y*uFocal*uFit.x);
  vec3 col=world(uEye,d);
  vec3 a=toBubble(uEye),b=dirIn(d);
  // 先和包围盒求交，盒外不步进
  #ifdef PAIR
  vec2 span=vec2(min(uPair.x,uPair.y)-1.1,max(uPair.x,uPair.y)+1.1);
#else
  vec2 span=vec2(-1.08,1.02);
#endif
  vec3 lo=(vec3(span.x,-1.3,-H-.02)-a)/b,hi=(vec3(span.y,.79,H+.02)-a)/b;
  vec3 t0=min(lo,hi),t1=max(lo,hi);
  float t=max(max(t0.x,t0.y),t0.z),far=min(min(t1.x,t1.y),t1.z);
  if(far>t&&far>0.){
    float near=1e3,at=t;
    for(int i=0;i<48;i++){
      float s=solid(a+b*t),k=s/(t*cone);
      if(k<near){near=k;at=t;}
      if(k<.4||t>far)break;
      t+=s;
    }
    float cover=smoothstep(1.4,-.2,near);
    if(cover>0.){
      vec3 p=a+b*at;
      vec3 e=uEye+d*(at+.45);
      vec3 bent=normalize(d+vec3(0.,.02,0.));
      col=mix(col,bubbleColor(p,d,world(e,bent)),cover);
    }
  }
  o=vec4(col,1.);
}`;
const ALONE = room(false);
const TOGETHER = room(true);

interface Hour {
  sky: Rgb;
  rim: Rgb;
  floor: Rgb;
  amb: Rgb;
  sun: Rgb;
  dusk: number;
}
const hour = (sky: string, rim: string, floor: string, amb: number, sun: Rgb, dusk: number): Hour => ({ sky: hex(sky), rim: hex(rim), floor: hex(floor), amb: [amb, amb * 0.95, amb * 0.9], sun, dusk });
/* 亮色版：午后、黄昏、暮色、入夜；暗色版：昏暗的屋里斜进来一束光、余晖、入夜。入夜以后两版一样 */
const NOON = hour("#FFFCF8", "#FFF3E6", "#FFF8EF", 0.6, [0.56, 0.52, 0.47], 0);
const DUSK = hour("#E58F62", "#FFAE6E", "#E8A880", 0.42, [1.35, 0.72, 0.34], 0.5);
const LATE = hour("#191410", "#2A1A12", "#241D18", 0.16, [2.4, 1.8, 1.2], 0.12);
const EMBER = hour("#0E0A08", "#5E3324", "#3A2A20", 0.16, [0.7, 0.42, 0.24], 0.3);
const GLOAM = hour("#3A2529", "#7A4030", "#6E4636", 0.16, [0.5, 0.26, 0.14], 0.3);
const NIGHT = hour("#0E0A08", "#150E0A", "#6A4A34", 0.02, [0, 0, 0], 0);

const mixHour = (a: Hour, b: Hour, t: number): Hour => ({ sky: blend(a.sky, b.sky, t), rim: blend(a.rim, b.rim, t), floor: blend(a.floor, b.floor, t), amb: blend(a.amb, b.amb, t), sun: blend(a.sun, b.sun, t), dusk: lerp(a.dusk, b.dusk, t) });

/** 按时间点插值 */
function along(keys: [number, Hour][], p: number): Hour {
  const i = Math.max(0, keys.findLastIndex(([at]) => at <= p));
  const next = keys[i + 1];
  return next ? mixHour(keys[i][1], next[1], smooth(keys[i][0], next[0], p)) : keys[i][1];
}

export interface LanternState {
  w: number;
  h: number;
  dark: boolean;
  time: number;
  aim: [number, number];
  /** 0 午后，1 夜里灯亮 */
  day: number;
  fit: Fit;
}

export function lanternShot(s: LanternState): Shot {
  const p = clamp(s.day);
  const now = along(s.dark ? [[0, LATE], [0.24, LATE], [0.6, EMBER], [0.92, NIGHT]] : [[0, NOON], [0.42, DUSK], [0.58, GLOAM], [0.92, NIGHT]], p);
  const height = lerp(0.7, -0.1, smooth(0, 0.8, p));
  const around = lerp(0.1, 0.62, p);
  const flat = Math.sqrt(1 - height * height);
  const aspect = s.w / s.h;
  const tall = aspect < 1;
  const yaw = s.aim[0] * 0.05;
  const pitch = -0.06 + s.aim[1] * 0.02;
  const [cy, sy, cp, sp] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch)];
  const dist = tall ? 8 : 6;
  return {
    frag: ALONE,
    bloom: 0.2,
    cut: s.dark || p > 0.5 ? 0.8 : 1.05,
    knee: lerp(s.dark ? 0.82 : 1, 0.82, smooth(0.3, 0.7, p)),
    grain: lerp(s.dark ? 0.02 : 0.01, 0.02, p),
    seed: (s.time % 1) * 61,
    uniforms: {
      uFit: s.fit,
      uShift: tall ? [0, 0.33] : [aspect * 0.36, -0.02],
      uEye: [sy * dist, 1.5, cy * dist],
      uCam: [cy, 0, -sy, sy * sp, cp, cy * sp, sy * cp, -sp, cy * cp],
      uFocal: 2.5,
      uSun: [Math.sin(around) * flat, height, -Math.cos(around) * flat],
      uSunC: now.sun,
      uSky: now.sky,
      uRim: now.rim,
      uFloor: now.floor,
      uAmb: now.amb,
      uDusk: now.dusk,
      uFall: [4, 1],
      uTint: [1, 0.6, 0.24],
      // 暗色版台面是黑的，影子反过来成了最亮的一块：透过来的光加强，颜色少染一些才是琥珀色
      uClear: s.dark ? 3.2 : 1.15,
      uStain: s.dark ? 0.6 : 0.9,
      uGather: s.dark ? 2.6 : 0.42,
      uMilk: s.dark ? [0.3, 0.12] : [0.1, 0.55],
      uLamp: smooth(0.44, 0.84, p),
      uTurn: -0.38 + s.aim[0] * 0.08,
    },
  };
}

const DAWN = hour("#3E2022", "#F08A4C", "#B87B5C", 0.3, [1.25, 0.6, 0.26], 0.3);

export interface DawnState {
  w: number;
  h: number;
  dark: boolean;
  time: number;
  aim: [number, number];
  /** 0 还在夜里、只有左边亮着；1 天亮、光到了右边 */
  dawn: number;
  fit: Fit;
}

export function dawnShot(s: DawnState): Shot {
  const p = clamp(s.dawn);
  const now = along([[0.18, NIGHT], [0.9, DAWN]], Math.max(p, 0.18));
  const aspect = s.w / s.h;
  const tall = aspect < 1;
  const meet = smooth(0, 0.42, p) - smooth(0.7, 1, p) * 0.16;
  const wide = tall ? 1.5 : 3;
  const apart = lerp(wide, 0.965, meet);
  const flow = smooth(0.42, 0.66, p);
  const yaw = s.aim[0] * 0.05;
  const pitch = -0.045 + s.aim[1] * 0.02;
  const [cy, sy, cp, sp] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch)];
  const dist = tall ? 13 : 7.6;
  return {
    frag: TOGETHER,
    bloom: 0.2,
    cut: 0.8,
    knee: 0.82,
    grain: 0.02,
    seed: (s.time % 1) * 61,
    uniforms: {
      uFit: s.fit,
      uShift: tall ? [0, -0.46] : [0, -0.26],
      uEye: [sy * dist, 1.5, cy * dist],
      uCam: [cy, 0, -sy, sy * sp, cp, cy * sp, sy * cp, -sp, cy * cp],
      uFocal: 2.5,
      uSun: [0.02, lerp(-0.12, 0.1, smooth(0.35, 1, p)), -0.99],
      uSunC: now.sun,
      uSky: now.sky,
      uRim: now.rim,
      uFloor: now.floor,
      uAmb: now.amb,
      uDusk: now.dusk,
      // 天边亮、头顶暗，上方的浅色字才看得清；竖屏机位远，同样的画面要收得更紧
      uFall: tall ? [11, 2.2] : [8, 1.4],
      uTint: [1, 0.6, 0.24],
      uClear: lerp(1, 0.35, p),
      uStain: 0.9,
      uGather: 0.42,
      uMilk: [0.1, 0.55],
      uLamp: 1,
      uTurn: 0,
      uPair: [-apart, apart, 1 - flow * 0.97, flow],
    },
  };
}
