import * as T from "three";

const waterUniforms = {
  time: new T.Uniform(0),
  sun: new T.Uniform(new T.Vector3(0, 1, 0)),
  sky: new T.Uniform(new T.Color(0x42636b)),
  strength: new T.Uniform(0),
  enabled: new T.Uniform(0),
};

/** Give explicitly named source water a small analytic Fresnel and sun-glint treatment. */
export function installDublinWaterShader(material: T.MeshStandardMaterial) {
  if (material.name !== "WATER" || material.userData.dublinWaterShader) return;
  material.userData.dublinWaterShader = true;
  const upstreamCompile = material.onBeforeCompile.bind(material);
  const upstreamKey = material.customProgramCacheKey.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    upstreamCompile(shader, renderer);
    Object.assign(shader.uniforms, {
      uDublinWaterTime: waterUniforms.time,
      uDublinWaterSun: waterUniforms.sun,
      uDublinWaterSky: waterUniforms.sky,
      uDublinWaterStrength: waterUniforms.strength,
      uDublinWaterEnabled: waterUniforms.enabled,
    });
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vDublinWaterPosition;\nvarying vec3 vDublinWaterNormal;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvDublinWaterPosition = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvDublinWaterNormal = normalize(mat3(modelMatrix) * normal);");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>
varying vec3 vDublinWaterPosition;
varying vec3 vDublinWaterNormal;
uniform float uDublinWaterTime;
uniform vec3 uDublinWaterSun;
uniform vec3 uDublinWaterSky;
uniform float uDublinWaterStrength;
uniform float uDublinWaterEnabled;`)
      .replace("#include <opaque_fragment>", `
        if (uDublinWaterEnabled > 0.5) {
          vec2 p = vDublinWaterPosition.xz;
          float waveA = sin(dot(p, vec2(0.013, 0.009)) + uDublinWaterTime * 0.7);
          float waveB = sin(dot(p, vec2(-0.007, 0.018)) - uDublinWaterTime * 0.53);
          vec3 waterNormal = normalize(vDublinWaterNormal + vec3(0.09 * waveA, 0.0, 0.09 * waveB));
          vec3 viewDirection = normalize(cameraPosition - vDublinWaterPosition);
          if (dot(waterNormal, viewDirection) < 0.0) waterNormal = -waterNormal;
          float fresnel = pow(1.0 - clamp(dot(waterNormal, viewDirection), 0.0, 1.0), 4.0);
          outgoingLight = mix(outgoingLight, uDublinWaterSky, 0.38 * fresnel);
          vec3 halfDirection = normalize(normalize(uDublinWaterSun) + viewDirection);
          float glint = pow(max(dot(waterNormal, halfDirection), 0.0), 72.0);
          outgoingLight += vec3(1.0, 0.78, 0.56) * glint * uDublinWaterStrength;
        }
        #include <opaque_fragment>`);
  };
  material.customProgramCacheKey = () => `${upstreamKey()}:dublin-water-fresnel-v1`;
  material.needsUpdate = true;
}

/** Update shared shader inputs. A zero time freezes the waves for reduced motion and comparison. */
export function updateDublinWater(timeSeconds: number, sun: T.Vector3, sky: T.Color, strength: number, enabled: boolean) {
  waterUniforms.time.value = timeSeconds;
  waterUniforms.sun.value.copy(sun).normalize();
  waterUniforms.sky.value.copy(sky);
  waterUniforms.strength.value = strength;
  waterUniforms.enabled.value = enabled ? 1 : 0;
}
