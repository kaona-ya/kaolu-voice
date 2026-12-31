/**
 * The light of the dictation card, the same as on the phone (KaonaVoiceLight.metal), drawn with WebGL 2.
 * It follows the voice while listening, sweeps the horizon while the text is corrected, and computes nothing at rest.
 */
export type VoiceLook = "both" | "dawn" | "cursor";

const SHAPE: Record<VoiceLook, number> = { both: 0, dawn: 1, cursor: 2 };

export interface VoiceLightState {
  look: VoiceLook;
  /** Height of the top of the horizon in the card, in pixels. */
  horizon: number;
  caret: { x: number; y: number };
  /** -1 when the text runs from right to left. */
  side: 1 | -1;
  /** Voice, 0 to 1. */
  level: number;
  listening: boolean;
  processing: boolean;
  /** Fixed level, for a picture that does not move. */
  still: number | null;
}

export interface VoiceLight {
  set(next: Partial<VoiceLightState>): void;
  redraw(): void;
  /** Gives the graphics context back: a page only gets a few. */
  free(): void;
}

const VERTEX = "#version 300 es\nin vec2 a;void main(){gl_Position=vec4(a,0.,1.);}";
const FRAGMENT = `#version 300 es
precision highp float;out vec4 o;uniform vec2 size;uniform float dpr,look,horizon,side,time,phase,fast,slow,process,listen;uniform vec4 caret;uniform float past[66];
float at(float age){float i=clamp(age*60.,0.,64.999);int k=int(i);return mix(past[k],past[k+1],i-float(k));}
float around(float a){return (at(a)+at(a+.05)+at(a+.10)+at(a+.15)+at(a+.20))*.2;}
float hash(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*f*(f*(f*6.-15.)+10.);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
vec3 hue(float t){vec3 c[4]=vec3[4](vec3(.955,.045,.195),vec3(.45,.107,1.),vec3(.02,.28,1.),vec3(.033,.83,.48));t=fract(t)*4.;int i=int(t);return mix(c[i],c[(i+1)%4],smoothstep(0.,1.,fract(t)));}
float bar(vec2 q,float hh,float hw){return length(vec2(q.x,max(abs(q.y)-(hh-hw),0.)))-hw;}
float ex2(float x){return exp(-x*x);}
vec4 dawn(vec2 p,float top,float radius,float sun,float height,float width){
 float d=length(p-vec2(180.5,top+radius))-radius,dx=abs(p.x-sun);
 float live=mix(.35*fast+.65*slow,.16+.03*sin(time*3.),process);
 float v=mix(mix(live,around(dx*.0026),.5*smoothstep(0.,60.,dx)),live,process);
 float w=width*(.24+.76*live),near=ex2(dx/w),wide=ex2(dx/(w*1.7+8.));
 float air=.90+.20*noise(vec2(p.x*.008+time*.10,time*.16+phase*.5));
 float k=3.2+height*v*(.12+.88*wide)*air,e=max(d,0.)/k,above=smoothstep(-.6,.6,d);
 vec3 sky=mix(vec3(.82,1.,.98),hue(.71),smoothstep(0.,.5,e));sky=mix(sky,hue(.52),smoothstep(.4,1.5,e));sky=mix(sky,hue(.27),smoothstep(1.4,3.3,e));
 vec3 l=sky*exp(-e*1.12)*above*wide*(.05*listen+1.70*v)+sky*exp(-e*.42)*above*wide*.07*v;
 float line=exp(-abs(d)/.45)*.85+exp(-abs(d)/1.6)*.24,edge=ex2((p.x-180.5)/125.);
 l+=mix(vec3(1.),hue(.60),.12)*line*(mix(.075,.11,listen)*edge+2.*near*(.10*listen+1.15*v));
 l+=hue(.55)*exp(d/11.)*step(d,0.)*near*.12*v;
 return vec4(l,listen*.34*smoothstep(1.,-1.,d)*exp(min(d,0.)/70.));}
void main(){
 vec2 pos=vec2(gl_FragCoord.x,size.y*dpr-gl_FragCoord.y)/dpr;float scale=361./max(size.x,1.);vec2 p=vec2(pos.x*scale,pos.y),q=pos-caret.xy;
 vec3 l=vec3(0.);float shade=0.,grain=.045;
 if(look<1.5){bool alone=look>.5;float sw=sin(time*1.9);
  float sun=alone?mix(180.5+16.*sin(time*.23)+9.*sin(phase*.6),180.5+84.*sw,process):mix(caret.z*scale,180.5+105.*sw,process);
  vec4 s=alone?dawn(p,horizon,900.,sun,24.,58.):dawn(p,horizon,520.,sun,22.,58.);l=s.rgb;shade=s.a;
  if(alone){float x=abs(p.x-180.5);l*=smoothstep(174.,112.,x)*smoothstep(horizon-102.,horizon-72.,p.y);shade*=smoothstep(174.,90.,x)*smoothstep(horizon+30.,horizon+6.,p.y);}
  else{l*=smoothstep(horizon-106.,horizon-50.,p.y)*.85+.15;float v=mix(fast,0.,process)*listen,d=bar(q,12.5+2.5*v,1.25+.25*v);
   l+=vec3(1.)*smoothstep(.45,-.45,d)*mix(.55,1.5,listen)*(1.-.75*process)*caret.w;l+=mix(hue(.56),vec3(1.),.35)*exp(-max(d,0.)/(1.8+2.2*v))*.10*v*caret.w;}
 }else{grain=.03;float open=smoothstep(.03,.30,mix(slow,.34,process))*listen;
  for(int i=0;i<5;i++){float f=float(i),v=mix(at(f*.09),.20+.55*pow(.5+.5*sin(time*5.-f*1.1),2.),process);
   float tall=mix(12.5,2.2+14.6*pow(v,1.25)*(1.-.06*f)*(.70+.30*sin(phase*11.+f*2.3)),open),d=bar(q-vec2(side*f*6.2*open,0.),tall,mix(1.25,1.4,open));
   vec3 c=i==0?vec3(1.):hue(.66-.095*f);float force=i==0?mix(.55,1.5,listen):open*(1.25-.13*f);
   l+=c*smoothstep(.45,-.45,d)*force;l+=mix(c,hue(.60),i==0?.6:0.)*exp(-max(d,0.)/(2.2+3.*v))*.075*force*(.1+v)*listen;}
  l*=caret.w;}
 float m=max(l.r,max(l.g,l.b));l=mix(l,vec3(dot(l,vec3(.3,.5,.2))),clamp((m-.9)*.35,0.,.75));l=pow(1.-exp(-l*1.35),vec3(1./2.2));
 float g=hash(floor(pos*3.)+fract(time)*61.7)-.5;l=max(l+g*(grain*sqrt(m)+.006)*smoothstep(0.,.004,m),0.);
 float a=min(max(max(l.r,max(l.g,l.b)),shade),1.);o=vec4(min(l,vec3(a)),a);}`;

const UNIFORMS = [
  "size", "dpr", "look", "horizon", "side", "time", "phase", "fast", "slow", "process", "listen", "caret", "past",
] as const;
const STEP = 1 / 60;

/** null without WebGL 2: the card stays dark, everything else works. */
export function voiceLight(canvas: HTMLCanvasElement): VoiceLight | null {
  const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, preserveDrawingBuffer: true });
  const program = gl?.createProgram();
  if (!gl || !program) return null;
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const corner = gl.getAttribLocation(program, "a");
  gl.enableVertexAttribArray(corner);
  gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
  const at = Object.fromEntries(UNIFORMS.map((n) => [n, gl.getUniformLocation(program, n)])) as Record<
    (typeof UNIFORMS)[number],
    WebGLUniformLocation | null
  >;

  const s: VoiceLightState = {
    look: "both", horizon: 180, caret: { x: 26, y: 37 }, side: 1, level: 0, listening: false, processing: false, still: null,
  };
  let time = 0, phase = 0, fast = 0, slow = 0, listen = 0, process = 0;
  let caretX = 26, caretY = 37, sunX = 26;
  let late = 0, last = 0, frame = 0, freed = false;
  /** Levels of the last second, the newest first. */
  const past = new Float32Array(66);
  const levels = new Float32Array(68);
  const follow = (value: number, goal: number, dt: number, tau: number) => value + (goal - value) * (1 - Math.exp(-dt / tau));

  function draw() {
    const w = canvas.clientWidth, h = canvas.clientHeight, dpr = Math.min(2, window.devicePixelRatio || 1);
    if (!gl || freed || !w) return;
    const pw = Math.round(w * dpr), ph = Math.round(h * dpr);
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    gl.viewport(0, 0, pw, ph);
    gl.uniform2f(at.size, w, h);
    gl.uniform1f(at.dpr, dpr);
    gl.uniform1f(at.look, SHAPE[s.look]);
    gl.uniform1f(at.horizon, s.horizon);
    gl.uniform1f(at.side, s.side);
    gl.uniform4f(at.caret, caretX, caretY, sunX, 1);
    gl.uniform1f(at.time, time);
    gl.uniform1f(at.phase, phase);
    gl.uniform1f(at.fast, fast);
    gl.uniform1f(at.slow, slow);
    gl.uniform1f(at.process, process);
    gl.uniform1f(at.listen, listen);
    gl.uniform1fv(at.past, past);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function step(now: number) {
    frame = 0;
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
    last = now;
    const on = s.listening || s.processing;
    time = (time + dt) % 3600;
    listen = follow(listen, on ? 1 : 0, dt, 0.16);
    process = follow(process, s.processing ? 1 : 0, dt, 0.16);
    // On a new line the caret jumps and the dawn glides.
    if (Math.abs(s.caret.y - caretY) > 14) ({ x: caretX, y: caretY } = s.caret);
    caretX = follow(caretX, s.caret.x, dt, 0.055);
    caretY = follow(caretY, s.caret.y, dt, 0.055);
    sunX = follow(sunX, s.caret.x, dt, 0.28);
    for (late += dt; late >= STEP; late -= STEP) {
      const goal = s.listening ? s.level : 0;
      fast = follow(fast, goal, STEP, goal > fast ? 0.04 : 0.15);
      slow = follow(slow, fast, STEP, fast > slow ? 0.09 : 0.32);
      levels.copyWithin(1, 0);
      levels[0] = fast;
    }
    phase += slow * dt;
    past[0] = levels[0];
    for (let i = 1; i < past.length; i++) past[i] = levels[i] + ((levels[i - 1] - levels[i]) * late) / STEP;
    draw();
    const moving = listen > 0.004 || fast > 0.004 || Math.abs(caretX - s.caret.x) > 0.2 || Math.abs(sunX - s.caret.x) > 0.3;
    if (on || moving) {
      frame = requestAnimationFrame(step);
      return;
    }
    last = listen = fast = slow = 0;
    past.fill(0);
    draw();
  }

  return {
    set(next) {
      Object.assign(s, next);
      if (freed) return;
      if (s.still != null) {
        cancelAnimationFrame(frame);
        frame = last = 0;
        listen = s.listening || s.processing ? 1 : 0;
        process = 0;
        fast = slow = listen ? s.still : 0;
        past.fill(fast);
        caretX = sunX = s.caret.x;
        caretY = s.caret.y;
        draw();
      } else if (!frame) frame = requestAnimationFrame(step);
    },
    redraw: draw,
    free() {
      freed = true;
      cancelAnimationFrame(frame);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}

let previews: Record<VoiceLook, string> | null = null;

/** One small picture per look, drawn once for the whole session. */
export function lookPreviews(): Record<VoiceLook, string> | null {
  if (previews) return previews;
  const canvas = document.createElement("canvas");
  canvas.style.cssText = "position:absolute;width:128px;height:71px;visibility:hidden";
  document.body.append(canvas);
  const light = voiceLight(canvas);
  if (light) {
    const shot = (look: VoiceLook, horizon: number, x: number, y: number) => {
      light.set({ look, horizon, caret: { x, y }, listening: true, still: 0.62 });
      return canvas.toDataURL();
    };
    previews = { both: shot("both", 52, 40, 22), dawn: shot("dawn", 48, 40, 22), cursor: shot("cursor", 0, 34, 35) };
    light.free();
  }
  canvas.remove();
  return previews;
}
