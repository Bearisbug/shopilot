/**
 * 标志里最前面那只气泡（public/brand/symbol.svg）的精确距离场，内负外正。
 * 坐标以圆角矩形中心为原点、除以 30，y 向上：宽 ±1，高 ±.7667，尖角伸到 (-1, -1.24)。
 */
export const BUBBLE = `
float seg(vec2 p,vec2 a,vec2 b){vec2 e=b-a,v=p-a;return length(v-e*clamp(dot(v,e)/dot(e,e),0.,1.));}
const vec2 TA=vec2(-.7933,-.6197),T1=vec2(-1.0013,-1.1393),T2=vec2(-.8987,-1.2313),TB=vec2(-.0357,-.7667),TC=vec2(-.9333,-1.1666);
const vec2 D1=vec2(-.3717,-.9284),D2=vec2(-.8805,-.4740);
const float TR=.0733;
float bubble(vec2 p){
  vec2 s=vec2(p.x<0.?-1.:1.,p.y<0.?-1.:1.),q=abs(p)-vec2(.4,.1667);
  float box=min(max(q.x,q.y),0.)+length(max(q,0.))-.6;
  vec2 g=(q.x>0.&&q.y>0.)?normalize(q)*s:(q.x>q.y?vec2(s.x,0.):vec2(0.,s.y));
  vec2 c=p-box*g;
  float d=(c.x<TB.x&&c.y<TA.y)?min(length(p-TA),length(p-TB)):abs(box);
  d=min(d,min(seg(p,TA,T1),seg(p,TB,T2)));
  vec2 k=p-TC;
  float kl=length(k);
  bool tip=dot(k,D1)>0.&&dot(k,D2)>0.;
  if(tip)d=min(d,abs(kl-TR));
  bool in_=box<0.||kl<TR||(p.y<0.&&!tip&&dot(p-T1,vec2(.9284,-.3717))>0.&&dot(p-T2,vec2(-.4740,.8805))>0.&&dot(p-TA,vec2(-.1904,.9817))<0.&&dot(k,D1+D2)<.06);
  return in_?-d:d;
}`;
