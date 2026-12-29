/** Writes a color 3MF: every triangle carries its color, so panels and stitching open ready to print. */
import { STRIDE, type Mesh, type Part } from "./engine";
import type { Colorway } from "./viewer";

type Piece = { part: Part; mesh: Mesh };
type Colored = { name: string; points: number[]; faces: number[]; colors: string[] };

/** Turn the outsole over so its flat side is down and the tread prints on top. */
export function layFlat(part: Part, mesh: Mesh): Mesh {
  if (part !== "outsole") return mesh;
  const vertices = mesh.vertices.slice();
  for (let i = 0; i < vertices.length; i += STRIDE) {
    for (const k of [1, 2, 4, 5]) vertices[i + k] = -vertices[i + k];
  }
  return { ...mesh, vertices };
}

/** Side of the smallest square bed that fits the biggest part, turning it to fit. */
export function bedSize(meshes: Mesh[]): number {
  const sizes = meshes.map(({ vertices }) => {
    let best = Infinity;
    for (let degrees = 0; degrees <= 90; degrees++) {
      const [c, s] = [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)];
      let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
      for (let i = 0; i < vertices.length; i += STRIDE * 5) {
        const x = vertices[i] * c - vertices[i + 1] * s;
        const y = vertices[i] * s + vertices[i + 1] * c;
        x0 = Math.min(x0, x), x1 = Math.max(x1, x), y0 = Math.min(y0, y), y1 = Math.max(y1, y);
      }
      best = Math.min(best, Math.max(x1 - x0, y1 - y0));
    }
    return best;
  });
  return Math.ceil(Math.max(...sizes));
}

/** Distance between stitches on the print and on screen, in radians per millimeter. */
export const STITCH = 1.2;
const LEVEL = { edge: 0.5, from: 0.7, to: 0.86 };

/** One surface being cut along the lines where its color changes. Paint is kept as 3 numbers per point. */
class Surface {
  constructor(
    public points: number[],
    public paint: number[],
    public faces: number[],
  ) {}

  /** Split every edge where `value` crosses zero. Both triangles on an edge get the same new point, so nothing opens up. */
  cut(value: (i: number) => number, only: (i: number) => boolean = () => true) {
    const made = new Map<number, number>();
    const count = this.points.length / 3;
    const field = Array.from({ length: count }, (_, i) => value(i));
    const active = Array.from({ length: count }, (_, i) => only(i));
    const middle = (a: number, b: number): number => {
      if (!active[a] || !active[b] || field[a] * field[b] >= 0) return -1;
      const [lo, hi] = a < b ? [a, b] : [b, a];
      const key = lo * count + hi;
      let point = made.get(key);
      if (point === undefined) {
        const t = field[lo] / (field[lo] - field[hi]);
        point = this.points.length / 3;
        for (const list of [this.points, this.paint]) {
          for (let k = 0; k < 3; k++) list.push(list[lo * 3 + k] + (list[hi * 3 + k] - list[lo * 3 + k]) * t);
        }
        made.set(key, point);
      }
      return point;
    };
    const next: number[] = [];
    for (let f = 0; f < this.faces.length; f += 3) {
      const [a, b, c] = [this.faces[f], this.faces[f + 1], this.faces[f + 2]];
      const [ab, bc, ca] = [middle(a, b), middle(b, c), middle(c, a)];
      const hits = Number(ab >= 0) + Number(bc >= 0) + Number(ca >= 0);
      if (!hits) next.push(a, b, c);
      else if (hits === 3) next.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
      else {
        // Turn the triangle so the cut starts on its first edge.
        const [p, q, r, pq, qr] =
          ab >= 0 && (bc >= 0 || hits === 1) ? [a, b, c, ab, bc] : bc >= 0 ? [b, c, a, bc, ca] : [c, a, b, ca, ab];
        if (hits === 1) next.push(p, pq, r, pq, q, r);
        else next.push(pq, q, qr, p, pq, qr, p, qr, r);
      }
    }
    this.faces = next;
  }
}

function color(part: Part, look: Colorway, overlay: number, accent: number, detail: number, wave: number): string {
  if (part !== "upper" && part !== "tongue") return look[part];
  if (detail > 0.5) return look.laces;
  if (detail < -0.5) return look.lining;
  const seam = (x: number) => x > LEVEL.from && x < LEVEL.to;
  if ((seam(overlay) || seam(accent)) && wave > 0 && Math.abs(detail) < 0.05) return look.laces;
  return accent > 0.5 ? look.accent : overlay > 0.5 ? look.overlay : look.main;
}

function paint({ part, mesh }: Piece, look: Colorway): Colored {
  const points: number[] = [];
  const paints: number[] = [];
  for (let i = 0; i < mesh.vertices.length; i += STRIDE) {
    points.push(mesh.vertices[i], mesh.vertices[i + 1], mesh.vertices[i + 2]);
    paints.push(mesh.vertices[i + 6], mesh.vertices[i + 7], mesh.vertices[i + 8]);
  }
  const s = new Surface(points, paints, Array.from(mesh.indices));
  if (part === "upper" || part === "tongue") {
    s.cut((i) => s.paint[i * 3 + 2] - 0.5);
    s.cut((i) => s.paint[i * 3 + 2] + 0.5);
    for (const k of [0, 1]) {
      for (const level of Object.values(LEVEL)) s.cut((i) => s.paint[i * 3 + k] - level);
      const near = (i: number) => s.paint[i * 3 + k] > LEVEL.from - 0.001 && s.paint[i * 3 + k] < LEVEL.to + 0.001;
      s.cut((i) => Math.sin((s.points[i * 3] + s.points[i * 3 + 2]) * STITCH), near);
    }
  }
  const colors: string[] = [];
  for (let f = 0; f < s.faces.length; f += 3) {
    const mean = (list: number[], k: number) => (list[s.faces[f] * 3 + k] + list[s.faces[f + 1] * 3 + k] + list[s.faces[f + 2] * 3 + k]) / 3;
    const wave = Math.sin((mean(s.points, 0) + mean(s.points, 2)) * STITCH);
    colors.push(color(part, look, mean(s.paint, 0), mean(s.paint, 1), mean(s.paint, 2), wave));
  }
  return { name: part, points: s.points, faces: s.faces, colors };
}

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const distance = (a: string, b: string) => Math.hypot(...channels(a).map((x, i) => x - channels(b)[i]));

/** Swap the closest colors for each other until they fit in the printer. The hidden lining gives way first, then small areas. */
function limitColors(pieces: Colored[], most: number, lining: string): string[] {
  const area = new Map<string, number>();
  for (const { colors } of pieces) for (const c of colors) area.set(c, (area.get(c) ?? 0) + 1);
  const become = new Map<string, string>();
  for (;;) {
    const left = [...area.keys()];
    let best = { gap: Infinity, from: "", to: "" };
    for (const a of left) {
      for (const b of left) {
        if (a === b || b === lining || (a !== lining && area.get(a)! > area.get(b)!)) continue;
        const gap = distance(a, b) * (a === lining ? 0.35 : 1);
        if (gap < best.gap) best = { gap, from: a, to: b };
      }
    }
    // Shades this close look the same in filament, so never spend a slot on both.
    if (!best.from || (left.length <= most && distance(best.from, best.to) > 30)) break;
    area.set(best.to, area.get(best.to)! + area.get(best.from)!);
    area.delete(best.from);
    become.set(best.from, best.to);
  }
  const final = (c: string): string => (become.has(c) ? final(become.get(c)!) : c);
  for (const piece of pieces) piece.colors = piece.colors.map(final);
  return [...area.keys()].sort((a, b) => area.get(b)! - area.get(a)!);
}

/** How slicers in the Prusa family mark a whole triangle as painted with filament 1, 2, 3 and so on. */
const mark = (slot: number) => (slot < 3 ? (slot * 4).toString(16).toUpperCase() : `${(slot - 3).toString(16).toUpperCase()}C`);

function model(pieces: Colored[], palette: string[]): string {
  const out: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:m="http://schemas.microsoft.com/3dmanufacturing/material/2015/02" xmlns:slic3rpe="http://schemas.slic3r.org/3mf/2017/06">\n',
    '<metadata name="Application">Sneaker Studio</metadata>\n<metadata name="slic3rpe:MmPaintingVersion">1</metadata>\n<resources>\n<m:colorgroup id="1">',
    ...palette.map((c) => `<m:color color="${c.toUpperCase()}FF"/>`),
    "</m:colorgroup>\n",
  ];
  const items: string[] = [];
  let row = 0;
  pieces.forEach(({ name, points, faces, colors }, i) => {
    const used = new Map<number, number>();
    const corners: string[] = [];
    const triangles: string[] = [];
    let [low, high, floor] = [Infinity, -Infinity, Infinity];
    const point = (p: number) => {
      let index = used.get(p);
      if (index === undefined) {
        used.set(p, (index = used.size));
        const [x, y, z] = [points[p * 3], points[p * 3 + 1], points[p * 3 + 2]];
        corners.push(`<vertex x="${x.toFixed(4)}" y="${y.toFixed(4)}" z="${z.toFixed(4)}"/>`);
        low = Math.min(low, y);
        high = Math.max(high, y);
        floor = Math.min(floor, z);
      }
      return index;
    };
    for (let f = 0; f < colors.length; f++) {
      const slot = palette.indexOf(colors[f]);
      const [a, b, c] = [point(faces[f * 3]), point(faces[f * 3 + 1]), point(faces[f * 3 + 2])];
      const code = mark(slot + 1);
      triangles.push(`<triangle v1="${a}" v2="${b}" v3="${c}" pid="1" p1="${slot}" paint_color="${code}" slic3rpe:mmu_segmentation="${code}"/>`);
    }
    out.push(`<object id="${i + 2}" name="${name}" type="model" pid="1" pindex="0"><mesh><vertices>`, corners.join(""), "</vertices><triangles>", triangles.join(""), "</triangles></mesh></object>\n");
    items.push(`<item objectid="${i + 2}" transform="1 0 0 0 1 0 0 0 1 160 ${(row - low + 10).toFixed(3)} ${(-floor).toFixed(3)}"/>`);
    row += high - low + 10;
  });
  out.push("</resources>\n<build>", ...items, "</build>\n</model>");
  return out.join("");
}

// The file itself is a zip -------------------------------------------------------------------------

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});

async function zip(files: Record<string, string>): Promise<Blob> {
  const body: BlobPart[] = [];
  const index: BlobPart[] = [];
  let at = 0;
  let listed = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = new TextEncoder().encode(text);
    let crc = 0xffffffff;
    for (const byte of data) crc = CRC[(crc ^ byte) & 255] ^ (crc >>> 8);
    const packed = await new Response(new Blob([data]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer();
    const label = new TextEncoder().encode(name);
    // Version, flags, method (deflate), time, date, checksum, sizes, name length, extra length.
    const shared = new DataView(new ArrayBuffer(26));
    [20, 0, 8, 0, 0x5c21].forEach((x, i) => shared.setUint16(i * 2, x, true));
    [(crc ^ 0xffffffff) >>> 0, packed.byteLength, data.length].forEach((x, i) => shared.setUint32(10 + i * 4, x, true));
    shared.setUint16(22, label.length, true);
    body.push(new Uint8Array([0x50, 0x4b, 3, 4]), shared, label, packed);
    const tail = new DataView(new ArrayBuffer(14));
    tail.setUint32(10, at, true);
    index.push(new Uint8Array([0x50, 0x4b, 1, 2, 20, 0]), shared, tail, label);
    at += 30 + label.length + packed.byteLength;
    listed += 46 + label.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, Object.keys(files).length, true);
  end.setUint16(10, Object.keys(files).length, true);
  end.setUint32(12, listed, true);
  end.setUint32(16, at, true);
  return new Blob([...body, ...index, end], { type: "model/3mf" });
}

export async function to3mf(pieces: Piece[], look: Colorway, most: number): Promise<{ file: Blob; palette: string[] }> {
  const painted = pieces.map((piece) => paint(piece, look));
  const palette = limitColors(painted, most, look.lining);
  const file = await zip({
    "[Content_Types].xml":
      '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>',
    "_rels/.rels":
      '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>',
    "3D/3dmodel.model": model(painted, palette),
  });
  return { file, palette };
}
