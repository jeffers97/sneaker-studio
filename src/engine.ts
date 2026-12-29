/** Talks to the geometry engine, which is written in Blood and compiled to WebAssembly. */
import engineUrl from "./engine.wasm?url&inline";

export const PARTS = ["upper", "midsole", "outsole", "last", "tongue", "laces"] as const;
export type Part = (typeof PARTS)[number];

/** The order matters: it matches `read_shoe` in engine/api.blood. */
export type Settings = {
  length: number;
  ball: number;
  instep: number;
  heel: number;
  wall: number;
  toeBox: number;
  collar: number;
  flare: number;
  stack: number;
  drop: number;
  spring: number;
  lugs: number;
  tread: number;
  left: number;
  gap: number;
};

export const STRIDE = 9;

export type Mesh = {
  /** 9 numbers per vertex: position, normal, then overlay, accent and detail paint. */
  vertices: Float32Array;
  indices: Uint32Array;
  /** 0 means the part is closed and printable. */
  openEdges: number;
  /** Millimeters around the opening the foot goes through, with the laces out. */
  opening: number;
};

type Exports = {
  memory: WebAssembly.Memory;
  __wasm_call_ctors?: () => void;
  blood_alloc(size: number, align: number): number;
  blood_free(pointer: number, size: number): void;
  sneaker_build(settings: number, count: number, part: number, fine: number, out: number, size: number): number;
};

const bytes = Uint8Array.from(atob(engineUrl.slice(engineUrl.indexOf(",") + 1)), (c) => c.charCodeAt(0));
const { instance } = await WebAssembly.instantiate(bytes, {});
const engine = instance.exports as Exports;
engine.__wasm_call_ctors?.();

function allocate(size: number): number {
  const pointer = engine.blood_alloc(size, 16) >>> 0;
  if (!pointer) throw new Error("The 3D engine ran out of memory.");
  return pointer;
}

/** The size only depends on the part and quality, so remember it after the first build. */
const words = new Map<string, number>();

export function build(settings: Settings, part: Part, fine: boolean): Mesh {
  const values = Object.values(settings);
  const kind = PARTS.indexOf(part);
  const input = allocate(values.length * 4);
  try {
    const run = (out: number, size: number) => {
      new Float32Array(engine.memory.buffer, input, values.length).set(values);
      return engine.sneaker_build(input, values.length, kind, fine ? 1 : 0, out, size) >>> 0;
    };
    const key = `${part}-${fine}`;
    const size = words.get(key) ?? run(input, 0);
    words.set(key, size);

    const output = allocate(size * 4);
    try {
      run(output, size);
      const data = new Uint32Array(engine.memory.buffer, output, size).slice();
      const [vertexCount, indexCount, openEdges] = data;
      const start = 4 + vertexCount * STRIDE;
      return {
        vertices: new Float32Array(data.buffer, 16, vertexCount * STRIDE),
        indices: data.subarray(start, start + indexCount),
        openEdges,
        opening: new Float32Array(data.buffer, 12, 1)[0],
      };
    } finally {
      engine.blood_free(output, size * 4);
    }
  } finally {
    engine.blood_free(input, values.length * 4);
  }
}

/** Pack meshes into one binary STL file, in millimetres. */
export function toStl(meshes: Mesh[]): Blob {
  const triangles = meshes.reduce((sum, mesh) => sum + mesh.indices.length / 3, 0);
  const file = new DataView(new ArrayBuffer(84 + triangles * 50));
  file.setUint32(80, triangles, true);
  let at = 84;
  for (const { vertices, indices } of meshes) {
    for (let i = 0; i < indices.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => {
        const v = indices[i + k] * STRIDE;
        return [vertices[v], vertices[v + 1], vertices[v + 2]];
      });
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
      const size = Math.hypot(...n) || 1;
      for (const value of [...n.map((x) => x / size), ...a, ...b, ...c]) {
        file.setFloat32(at, value, true);
        at += 4;
      }
      at += 2;
    }
  }
  return new Blob([file], { type: "model/stl" });
}
