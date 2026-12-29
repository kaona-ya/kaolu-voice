#include <metal_stdlib>
#include <SwiftUI/SwiftUI_Metal.h>
using namespace metal;

// La lumière de la carte de dictée : une aube derrière un horizon noir, et le curseur du texte.
// Les longueurs sont en points ; les largeurs de l'aube suivent celle de la carte (361 points de référence).
// La sortie est transparente là où il n'y a pas de lumière : la carte de verre reste visible dessous.

namespace {

struct Voice {
    float time, phase, fast, slow, process, listen;
    device const float *past;
    int count;
    // Niveau de la voix il y a `age` secondes.
    float at(float age) const {
        float i = clamp(age * 60.0, 0.0, float(count) - 1.001);
        int k = int(i);
        return mix(past[k], past[min(k + 1, count - 1)], i - float(k));
    }
    float around(float age) const {
        return (at(age) + at(age + .05) + at(age + .10) + at(age + .15) + at(age + .20)) * .2;
    }
};

struct Light { float3 color; float shade; };

float hash(float2 p) {
    float3 q = fract(float3(p.xyx) * .1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
}

float noise(float2 p) {
    float2 i = floor(p), f = fract(p);
    f = f * f * f * (f * (f * 6. - 15.) + 10.);
    return mix(mix(hash(i), hash(i + float2(1, 0)), f.x), mix(hash(i + float2(0, 1)), hash(i + float2(1, 1)), f.x), f.y);
}

// Les quatre couleurs de Flow, en lumière linéaire : rose, violet, bleu, menthe.
float3 hue(float t) {
    const float3 c[4] = { float3(.955, .045, .195), float3(.45, .107, 1.), float3(.02, .28, 1.), float3(.033, .83, .48) };
    t = fract(t) * 4.;
    int i = int(t);
    return mix(c[i], c[(i + 1) % 4], smoothstep(0., 1., fract(t)));
}

// Un trait vertical arrondi.
float bar(float2 q, float halfHeight, float halfWidth) {
    return length(float2(q.x, max(abs(q.y) - (halfHeight - halfWidth), 0.))) - halfWidth;
}

// L'horizon a son sommet à la hauteur `top` ; le soleil caché est en `sun`.
// La lumière naît au soleil, puis gagne les côtés avec un léger retard.
Light dawn(float2 p, float top, float radius, float sun, float height, float width, thread const Voice &voice) {
    float d = length(p - float2(180.5, top + radius)) - radius;
    float dx = abs(p.x - sun);
    float live = mix(.35 * voice.fast + .65 * voice.slow, .16 + .03 * sin(voice.time * 3.), voice.process);
    float v = mix(mix(live, voice.around(dx * .0026), .5 * smoothstep(0., 60., dx)), live, voice.process);
    float w = width * (.24 + .76 * live);
    float near = exp(-pow(dx / w, 2.)), wide = exp(-pow(dx / (w * 1.7 + 8.), 2.));
    float air = .90 + .20 * noise(float2(p.x * .008 + voice.time * .10, voice.time * .16 + voice.phase * .5));
    float k = 3.2 + height * v * (.12 + .88 * wide) * air;
    float e = max(d, 0.) / k, above = smoothstep(-.6, .6, d);
    float3 sky = mix(float3(.82, 1., .98), hue(.71), smoothstep(0., .5, e));
    sky = mix(sky, hue(.52), smoothstep(.4, 1.5, e));
    sky = mix(sky, hue(.27), smoothstep(1.4, 3.3, e));
    float3 light = sky * exp(-e * 1.12) * above * wide * (.05 * voice.listen + 1.70 * v) + sky * exp(-e * .42) * above * wide * .07 * v;
    float line = exp(-abs(d) / .45) * .85 + exp(-abs(d) / 1.6) * .24;
    float edge = exp(-pow((p.x - 180.5) / 125., 2.));
    light += mix(float3(1.), hue(.60), .12) * line * (mix(.075, .11, voice.listen) * edge + 2. * near * (.10 * voice.listen + 1.15 * v));
    light += hue(.55) * exp(d / 11.) * step(d, 0.) * near * .12 * v;
    return { light, voice.listen * .34 * smoothstep(1., -1., d) * exp(min(d, 0.) / 70.) };
}

} // namespace

/// look : 0 aube et curseur, 1 aube, 2 curseur. caret : x et y du curseur, x du soleil, opacité.
/// side : 1 quand le texte s'écrit de gauche à droite, -1 dans l'autre sens.
[[ stitchable ]] half4 kaonaVoiceLight(float2 position, half4 ignored, float2 size, float look, float horizon, float side, float4 caret,
                                       float time, float phase, float fast, float slow, float process, float listen,
                                       device const float *past, int count) {
    Voice voice = { time, phase, fast, slow, process, listen, past, count };
    float scale = 361. / max(size.x, 1.);
    float2 p = float2(position.x * scale, position.y);
    float2 q = position - caret.xy;
    float3 light = float3(0.);
    float shade = 0., grain = .045;

    if (look < 1.5) {
        bool alone = look > .5;
        float swing = sin(time * 1.9);
        float sun = alone ? mix(180.5 + 16. * sin(time * .23) + 9. * sin(phase * .6), 180.5 + 84. * swing, process)
                          : mix(caret.z * scale, 180.5 + 105. * swing, process);
        Light sky = alone ? dawn(p, horizon, 900., sun, 24., 58., voice) : dawn(p, horizon, 520., sun, 22., 58., voice);
        light = sky.color;
        shade = sky.shade;
        if (alone) {
            float x = abs(p.x - 180.5);
            light *= smoothstep(174., 112., x) * smoothstep(horizon - 102., horizon - 72., p.y);
            shade *= smoothstep(174., 90., x) * smoothstep(horizon + 30., horizon + 6., p.y);
        } else {
            light *= smoothstep(horizon - 106., horizon - 50., p.y) * .85 + .15;
            float v = mix(fast, 0., process) * listen;
            float d = bar(q, 12.5 + 2.5 * v, 1.25 + .25 * v);
            light += float3(1.) * smoothstep(.45, -.45, d) * mix(.55, 1.5, listen) * (1. - .75 * process) * caret.w;
            light += mix(hue(.56), float3(1.), .35) * exp(-max(d, 0.) / (1.8 + 2.2 * v)) * .10 * v * caret.w;
        }
    } else {
        grain = .03;
        float open = smoothstep(.03, .30, mix(slow, .34, process)) * listen;
        for (int i = 0; i < 5; i++) {
            float f = float(i);
            float v = mix(voice.at(f * .09), .20 + .55 * pow(.5 + .5 * sin(time * 5. - f * 1.1), 2.), process);
            float tall = mix(12.5, 2.2 + 14.6 * pow(v, 1.25) * (1. - .06 * f) * (.70 + .30 * sin(phase * 11. + f * 2.3)), open);
            float d = bar(q - float2(side * f * 6.2 * open, 0.), tall, mix(1.25, 1.4, open));
            float3 c = i == 0 ? float3(1.) : hue(.66 - .095 * f);
            float force = i == 0 ? mix(.55, 1.5, listen) : open * (1.25 - .13 * f);
            light += c * smoothstep(.45, -.45, d) * force;
            light += mix(c, hue(.60), i == 0 ? .6 : 0.) * exp(-max(d, 0.) / (2.2 + 3. * v)) * .075 * force * (.1 + v) * listen;
        }
        light *= caret.w;
    }

    // Cœur qui blanchit, grain fin contre les paliers, transparence selon la lumière.
    float l = max3(light.r, light.g, light.b);
    light = mix(light, float3(dot(light, float3(.3, .5, .2))), clamp((l - .9) * .35, 0., .75));
    light = pow(1. - exp(-light * 1.35), float3(1. / 2.2));
    float g = hash(floor(position * 3.) + fract(time) * 61.7) - .5;
    light = max(light + g * (grain * sqrt(l) + .006) * smoothstep(0., .004, l), 0.);
    float a = min(max(max3(light.r, light.g, light.b), shade), 1.);
    return half4(half3(min(light, a)), half(a));
}
