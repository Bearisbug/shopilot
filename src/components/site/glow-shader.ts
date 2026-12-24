/**
 * 首屏和页尾的光：标志里叠着的那几只气泡，一片片往右上方错开。
 * 最前一片是暗的，只留一圈细亮边；后面几片从它的右上角露出来，外沿是硬边，往里化成颗粒。
 * 长度都以画布高为单位，原点在画布正中，y 朝上。
 *
 * uPane  最前一片的中心 x、y，半宽，半高
 * uStack 往后每片错开多少 x、y，一共几片，圆角占半高的比例
 * uBeam  第一片亮在哪个角度，往后每片转多少，亮的那段多长（角度按长宽归一，右上角总是 π/4）
 * uTail  尾巴的大小，1 是标志里的比例，0 不画（两个根都落在气泡的边上，换大小也接得上）；画面从哪个高度淡出、到哪个高度全亮（从底边量起）
 * uLean  指针和滚动让每片多错开多少
 * uIn    出场走了多少，0 到 1
 */
export const VERT = `#version 300 es
void main(){ gl_Position = vec4(vec2((gl_VertexID << 1) & 2, gl_VertexID & 2) * 2. - 1., 0., 1.); }`;

export const FRAG = `#version 300 es
precision highp float;
uniform vec2 uRes, uLean;
uniform vec4 uPane, uStack;
uniform vec3 uBeam, uTail, uBase, uWarm, uHot;
uniform float uIn;
out vec4 color;
const float PI = 3.14159265;

float hash(vec2 p){
  uvec2 q = uvec2(p) * uvec2(1597334673u, 3812015801u);
  return float((q.x ^ q.y) * 1597334673u) / 4294967295.;
}
float box(vec2 p, vec2 b, float r){
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r;
}
float tri(vec2 p, vec2 a, vec2 b, vec2 c){
  vec2 e0 = b - a, e1 = c - b, e2 = a - c, v0 = p - a, v1 = p - b, v2 = p - c;
  vec2 q0 = v0 - e0 * clamp(dot(v0, e0) / dot(e0, e0), 0., 1.);
  vec2 q1 = v1 - e1 * clamp(dot(v1, e1) / dot(e1, e1), 0., 1.);
  vec2 q2 = v2 - e2 * clamp(dot(v2, e2) / dot(e2, e2), 0., 1.);
  float s = sign(e0.x * e2.y - e0.y * e2.x);
  vec2 d = min(min(vec2(dot(q0, q0), s * (v0.x * e0.y - v0.y * e0.x)), vec2(dot(q1, q1), s * (v1.x * e1.y - v1.y * e1.x))), vec2(dot(q2, q2), s * (v2.x * e2.y - v2.y * e2.x)));
  return -sqrt(d.x) * sign(d.y);
}
float gap(float a, float b){ return abs(mod(a - b + PI, 2. * PI) - PI); }
float grain(float v, float n){
  v = clamp(v, 0., 1.);
  v *= v * (3. - 2. * v);
  return clamp(v + (n - .5) * 1.05 * (1. - smoothstep(.55, 1., v)) * smoothstep(0., .1, v) * (.35 + v), 0., 1.);
}
vec3 ember(float v, float hot){
  vec3 deep = uWarm * vec3(.96, .64, .25);
  vec3 c = mix(uBase, deep * vec3(.21, .14, .17), smoothstep(0., .3, v));
  c = mix(c, deep, smoothstep(.22, .78, v));
  return mix(c, uHot, smoothstep(.8, 1., v) * hot);
}

void main(){
  vec2 p = (gl_FragCoord.xy - .5 * uRes) / uRes.y, b = uPane.zw;
  float n = hash(gl_FragCoord.xy), aa = 1.1 / uRes.y, r = uStack.w * b.y, s = uTail.x * b.y / 23.;
  vec2 k = r - b, root = k - r * vec2(.656, .755), tip = root - vec2(5.2, 17.) * s;
  vec3 c = uBase;
  for (float i = uStack.z; i > -.5; i--) {
    float on = smoothstep(0., 1., uIn * 1.9 - i * .15);
    vec2 q = p - uPane.xy - (uStack.xy * mix(.45, 1., uIn) + uLean) * i;
    float d = box(q, b, r);
    if (i < .5 && s > 0.) d = min(d, tri(q, k + vec2(uTail.x * .96 - .35, s / r - 1.) * r, tip + vec2(.3, .8) * s, root + vec2(.656, .755) * s) - s);
    float x = gap(atan(q.y / b.y, q.x / b.x), uBeam.x + (i - 1.) * uBeam.y) / (uBeam.z - .05 * i);
    float w = pow(max(0., 1. - x * x), 1.3) * on;
    vec3 t;
    if (i > .5) {
      vec2 e = max(abs(q) - b + r, 0.);
      float band = length(e) > 0. ? dot(e / length(e), uStack.xy) : uStack.y;
      float f = clamp(1. + d / band, 0., 1.), v = grain((f - 1. + w * 1.18) / .74, n);
      t = mix(uBase, ember(v, smoothstep(.35, 1., f) * .7), mix(1., .2, smoothstep(1., uStack.z + .4, i)));
    } else {
      float g = s > 0. ? max(0., 1. - length(q - tip) / (26. * s)) * on : 0.;
      t = mix(uBase, ember(grain(g * .74, n), 0.), .9);
      t += smoothstep(1.5 * aa, 0., abs(d + aa)) * uHot * (.09 * on + .5 * w + .6 * g);
    }
    c = mix(c, t, smoothstep(aa, -aa, d));
  }
  c = mix(uBase, c, smoothstep(uTail.y, uTail.z, gl_FragCoord.y / uRes.y));
  color = vec4(c + (n - .5) / 255., 1.);
}`;
