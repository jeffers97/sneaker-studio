import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { STITCH } from "./print";
import { PARTS, STRIDE, type Mesh, type Part } from "./engine";

export type Colorway = Record<
  "main" | "overlay" | "accent" | "laces" | "lining" | "midsole" | "outsole" | "last" | "tongue",
  string
>;

/** Paints crisp panel edges per pixel, wherever the engine's paint values cross one half. */
function paintedMaterial(part: Part) {
  const colors = Object.fromEntries(
    ["overlay", "accent", "laces", "lining"].map((name) => [`${name}Color`, { value: new THREE.Color() }]),
  );
  const material = new THREE.MeshStandardMaterial({ roughness: { upper: 0.78, midsole: 0.62, outsole: 0.7, last: 0.5, tongue: 0.8, laces: 0.85 }[part] });
  Object.assign(material, { defines: { STANDARD: "", [part === "tongue" ? "UPPER" : part.toUpperCase()]: "" } });
  material.userData.colors = colors;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, colors);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec3 paint;\nvarying vec3 vPaint, vSpot;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvPaint = paint;\nvSpot = position;");
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec3 vPaint, vSpot;
        uniform vec3 overlayColor, accentColor, lacesColor, liningColor;
        float cover(float amount) {
          float soft = max(fwidth(amount), 0.0001);
          return clamp((amount - 0.5) / soft + 0.5, 0.0, 1.0);
        }
        // Surface detail in millimeters: woven upper, and stitches just inside each panel's edge.
        float weave() {
          vec2 at = vec2(vSpot.x, vSpot.z + vSpot.y * 0.5) * 2.4;
          float blur = max(fwidth(at.x), fwidth(at.y));
          return sin(at.x + at.y) * sin(at.x - at.y) * (1.0 - smoothstep(0.45, 1.0, blur));
        }
        float stitch(float amount) {
          float line = smoothstep(0.68, 0.72, amount) * (1.0 - smoothstep(0.84, 0.88, amount));
          return line * smoothstep(-0.2, 0.2, sin((vSpot.x + vSpot.z) * ${STITCH.toFixed(2)}));
        }
        float speckle() {
          vec3 cell = floor(vSpot * 1.1);
          return fract(sin(dot(cell, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
        }`,
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        diffuseColor.rgb = mix(diffuseColor.rgb, overlayColor, cover(vPaint.x));
        diffuseColor.rgb = mix(diffuseColor.rgb, accentColor, cover(vPaint.y));
        diffuseColor.rgb = mix(diffuseColor.rgb, lacesColor, cover(vPaint.z));
        diffuseColor.rgb = mix(diffuseColor.rgb, liningColor, cover(-vPaint.z));
        #ifdef UPPER
          float seam = max(stitch(vPaint.x), stitch(vPaint.y)) * step(abs(vPaint.z), 0.04);
          diffuseColor.rgb = mix(diffuseColor.rgb, mix(lacesColor, diffuseColor.rgb, 0.25), seam);
        #endif
        #ifdef MIDSOLE
          diffuseColor.rgb *= 1.0 - 0.10 * step(0.88, speckle());
        #endif`,
      )
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
        #ifdef UPPER
        {
          float cloth = (1.0 - cover(vPaint.x)) * (1.0 - cover(vPaint.y)) * (1.0 - cover(vPaint.z));
          float height = weave() * mix(0.03, 0.13, cloth);
          vec3 dx = dFdx(-vViewPosition), dy = dFdy(-vViewPosition);
          vec3 rx = cross(dy, normal), ry = cross(normal, dx);
          float area = dot(dx, rx);
          normal = normalize(abs(area) * normal - sign(area) * (dFdx(height) * rx + dFdy(height) * ry));
        }
        #endif`,
      );
  };
  return material;
}

export class Viewer {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(28, 1, 10, 4000);
  private controls: OrbitControls;
  private shoe = new THREE.Group();
  private parts = new Map<Part, THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>>();
  private queued = false;
  private exploded = false;

  constructor(private box: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    box.append(this.renderer.domElement);

    const room = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = room.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.42;
    const sun = new THREE.DirectionalLight("#fff1e0", 2.6);
    sun.position.set(180, 420, 260);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.radius = 6;
    sun.shadow.normalBias = 0.6;
    Object.assign(sun.shadow.camera, { left: -220, right: 220, top: 220, bottom: -220, near: 50, far: 900 });
    const lamp = new THREE.DirectionalLight("#e8f0ff", 0.7); // Follows the camera, so the sole is lit too.
    this.camera.add(lamp);
    // Two lights from behind trace the shoe's outline against the dark studio.
    const rim = new THREE.DirectionalLight("#ffb07a", 2.4);
    rim.position.set(-420, 160, -300);
    const edge = new THREE.DirectionalLight("#9fc0ff", 2.2);
    edge.position.set(420, 200, -340);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(1600, 1600), new THREE.ShadowMaterial({ opacity: 0.55 }));
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(sun, rim, edge, this.camera, floor, this.shoe);
    this.shoe.rotation.x = -Math.PI / 2; // The engine uses z for up; three.js uses y.

    for (const part of PARTS) {
      const mesh = new THREE.Mesh(new THREE.BufferGeometry(), paintedMaterial(part));
      mesh.castShadow = mesh.receiveShadow = true;
      this.parts.set(part, mesh);
      this.shoe.add(mesh);
    }
    const last = this.parts.get("last")!;
    last.castShadow = false;

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enablePan = false;
    this.controls.minDistance = 280;
    this.controls.maxDistance = 1500;
    this.controls.addEventListener("change", () => this.draw());
    this.look("side");
    new ResizeObserver(() => this.resize()).observe(box);
  }

  look(view: "side" | "top" | "sole") {
    const spots = {
      side: new THREE.Vector3(250, 190, 620),
      top: new THREE.Vector3(60, 700, 160),
      sole: new THREE.Vector3(120, -560, 330),
    };
    this.camera.position.copy(spots[view]);
    this.controls.target.set(0, 48, 0);
    this.fit();
    this.controls.update();
    this.draw();
  }

  /** Step back on narrow screens so the whole shoe stays in view. */
  private fit() {
    const offset = this.camera.position.clone().sub(this.controls.target);
    offset.setLength((this.exploded ? 960 : 640) * Math.max(1, 1.12 / this.camera.aspect));
    this.camera.position.copy(this.controls.target).add(offset);
  }

  private resize() {
    const { clientWidth, clientHeight } = this.box;
    if (!clientWidth || !clientHeight) return;
    this.renderer.setSize(clientWidth, clientHeight);
    this.camera.aspect = clientWidth / clientHeight;
    this.camera.updateProjectionMatrix();
    this.fit();
    this.controls.update();
    this.draw();
  }

  setColors(colorway: Colorway) {
    for (const [part, { material }] of this.parts) {
      material.color.set(part === "upper" ? colorway.main : colorway[part]);
      for (const name of ["overlay", "accent", "laces", "lining"] as const) {
        material.userData.colors[`${name}Color`].value.set(colorway[name]);
      }
    }
    this.draw();
  }

  show(part: Part, data: Mesh) {
    const mesh = this.parts.get(part)!;
    const buffer = new THREE.InterleavedBuffer(data.vertices, STRIDE);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.InterleavedBufferAttribute(buffer, 3, 0));
    geometry.setAttribute("normal", new THREE.InterleavedBufferAttribute(buffer, 3, 3));
    geometry.setAttribute("paint", new THREE.InterleavedBufferAttribute(buffer, 3, 6));
    geometry.setIndex(new THREE.BufferAttribute(data.indices, 1));
    mesh.geometry.dispose();
    mesh.geometry = geometry;
    this.draw();
  }

  setVisible(part: Part, visible: boolean) {
    this.parts.get(part)!.visible = visible;
    this.draw();
  }

  /** Pull the parts apart to show how they fit together. */
  explode(on: boolean) {
    this.exploded = on;
    const lift = { upper: 60, last: 60, tongue: 95, laces: 135, midsole: 0, outsole: -45 };
    for (const [part, mesh] of this.parts) mesh.position.z = on ? lift[part] : 0;
    this.shoe.position.y = on ? 20 : 0;
    this.fit();
    this.controls.update();
    this.draw();
  }

  setWireframe(on: boolean) {
    for (const { material } of this.parts.values()) material.wireframe = on;
    this.draw();
  }

  /** See through the shoe to the last inside it. */
  setXray(on: boolean) {
    for (const [part, { material }] of this.parts) {
      if (part === "last") continue;
      material.transparent = on;
      material.opacity = on ? 0.28 : 1;
      material.depthWrite = !on;
      material.needsUpdate = true;
    }
    this.draw();
  }

  spin(on: boolean) {
    this.controls.autoRotate = on;
    this.controls.autoRotateSpeed = 2.4;
    this.renderer.setAnimationLoop(on ? () => this.controls.update() : null);
  }

  private draw() {
    if (this.queued) return;
    this.queued = true;
    requestAnimationFrame(() => {
      this.queued = false;
      this.renderer.render(this.scene, this.camera);
    });
  }
}
