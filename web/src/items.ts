import { BoxGeometry, BufferGeometry, Color, Float32BufferAttribute, Group, Mesh, MeshBasicMaterial, MeshLambertMaterial } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/** Pixel art for a held item: one row per line, "." is empty, other letters are looked up in colors. */
export interface ItemArt {
	rows: string[];
	colors: Record<string, string>;
}

// Original pixel art in a blocky style; not copied from any game's textures.
export const APPLE: ItemArt = {
	rows: [
		"......b.....",
		".....b.gg...",
		".....bggg...",
		"..rrrbrrr...",
		".rrhrrrrrr..",
		".rhrrrrrrrd.",
		".rrrrrrrrrd.",
		".rrrrrrrrrd.",
		".rrrrrrrrdd.",
		"..rrrrrrdd..",
		"...rrd.dd...",
	],
	colors: { r: "#d9262e", h: "#ff8a8a", d: "#8f1219", b: "#5b3b22", g: "#3fa34d" },
};
export const BREAD: ItemArt = {
	rows: [
		".......ttt..",
		".....tttyyt.",
		"...tttyyttt.",
		"..ttyyttyyt.",
		".tyyttyyttt.",
		".ttttyyttt..",
		".tbtttttt...",
		".bbbbttt....",
		"..bbbb......",
	],
	colors: { t: "#c98a3d", y: "#e8c27a", b: "#8a5a24" },
};
export const MEAT: ItemArt = {
	rows: [
		"...mmmm.....",
		"..mmmmmmm...",
		".mmfmmmmmm..",
		".mmmmmmfmmm.",
		".mmmmmmmmmm.",
		".mfmmmmmmmm.",
		".mmmmmmmmmm.",
		"..mmmmmfmm..",
		"...mmmmmm.ww",
		".......mmmww",
	],
	colors: { m: "#8b4a2b", f: "#c07a4e", w: "#efe6d2" },
};
export const FOODS = [APPLE, BREAD, MEAT];
/** Foods from the installed game that fill hunger well (5 or more points), and their size: 16 px items like the 12 px ones above. */
export const GAME_FOODS = ["item/cooked_beef", "item/cooked_porkchop", "item/cooked_chicken", "item/cooked_mutton", "item/cooked_salmon", "item/bread", "item/baked_potato", "item/golden_carrot", "item/pumpkin_pie"];
export const GAME_FOOD_TEXEL = 0.45;
/** A thin diagonal stick from the grip (bottom left) to the tip (top right). */
export const ROD: ItemArt = {
	rows: Array.from({ length: 14 }, (_, y) => ".".repeat(13 - y) + (y === 0 ? "s" : y < 10 ? "w" : "h") + ".".repeat(y)),
	colors: { s: "#c8c8c8", w: "#8a6a3f", h: "#4a3426" },
};
/** A fish facing left. */
export const FISH: ItemArt = {
	rows: [
		"....bbbb....",
		"..bbbbbbbb.t",
		".bebbbbbbbtt",
		"bbbllllbbbtt",
		".bbllllbb..t",
		"...bbbb.....",
	],
	colors: { b: "#5a8fb8", l: "#9cc3de", e: "#1b2433", t: "#4a7aa0" },
};

/** Pixel art from an image: one key per opaque color; pixels under half alpha are left out. */
export function artFromImage(image: HTMLImageElement): ItemArt {
	const c = document.createElement("canvas");
	c.width = image.width;
	c.height = image.height;
	const ctx = c.getContext("2d", { willReadFrequently: true })!;
	ctx.drawImage(image, 0, 0);
	const { data } = ctx.getImageData(0, 0, c.width, c.height);
	const keys = new Map<string, string>();
	const colors: Record<string, string> = {};
	const rows: string[] = [];
	for (let y = 0; y < c.height; y++) {
		let row = "";
		for (let x = 0; x < c.width; x++) {
			const i = (y * c.width + x) * 4;
			if (data[i + 3] < 128) {
				row += ".";
				continue;
			}
			const hex = "#" + [data[i], data[i + 1], data[i + 2]].map((v) => v.toString(16).padStart(2, "0")).join("");
			let key = keys.get(hex);
			if (!key) {
				key = String.fromCharCode(0x100 + keys.size);
				keys.set(hex, key);
				colors[key] = hex;
			}
			row += key;
		}
		rows.push(row);
	}
	return { rows, colors };
}

/** One small box per pixel, merged into one mesh, centered, `texel` world units per pixel. */
export function itemMesh(art: ItemArt, texel = 0.6): Mesh {
	const parts: BufferGeometry[] = [];
	const h = art.rows.length, w = Math.max(...art.rows.map((r) => r.length));
	const color = new Color();
	art.rows.forEach((row, y) =>
		[...row].forEach((ch, x) => {
			if (ch === ".") return;
			const box = new BoxGeometry(texel, texel, texel).toNonIndexed();
			box.translate((x - (w - 1) / 2) * texel, ((h - 1) / 2 - y) * texel, 0);
			color.set(art.colors[ch]);
			const n = box.getAttribute("position").count;
			box.setAttribute("color", new Float32BufferAttribute(Array.from({ length: n }, () => [color.r, color.g, color.b]).flat(), 3));
			parts.push(box);
		}),
	);
	const mesh = new Mesh(mergeGeometries(parts), new MeshLambertMaterial({ vertexColors: true }));
	parts.forEach((p) => p.dispose());
	return mesh;
}

/** Bits flying off food while eating: a few reused boxes with gravity. */
export class Crumbs {
	readonly group = new Group();
	private readonly bits: { mesh: Mesh; vx: number; vy: number; vz: number; life: number }[] = [];

	constructor(count = 10) {
		const geometry = new BoxGeometry(0.7, 0.7, 0.7);
		for (let i = 0; i < count; i++) {
			const mesh = new Mesh(geometry, new MeshBasicMaterial());
			mesh.visible = false;
			this.group.add(mesh);
			this.bits.push({ mesh, vx: 0, vy: 0, vz: 0, life: 0 });
		}
	}

	/** Throw one bit of the item's colors from (x, y, z) in the group's space. */
	spawn(art: ItemArt, x: number, y: number, z: number) {
		const bit = this.bits.find((b) => b.life <= 0);
		if (!bit) return;
		const colors = Object.values(art.colors);
		(bit.mesh.material as MeshBasicMaterial).color.set(colors[Math.floor(Math.random() * colors.length)]);
		bit.mesh.position.set(x, y, z);
		bit.vx = (Math.random() - 0.5) * 30;
		bit.vy = 10 + Math.random() * 15;
		bit.vz = 8 + Math.random() * 12;
		bit.life = 0.5;
		bit.mesh.scale.setScalar(1);
		bit.mesh.visible = true;
	}

	update(dt: number) {
		for (const b of this.bits) {
			if (b.life <= 0) continue;
			b.life -= dt;
			b.vy -= 120 * dt;
			b.mesh.position.x += b.vx * dt;
			b.mesh.position.y += b.vy * dt;
			b.mesh.position.z += b.vz * dt;
			b.mesh.scale.setScalar(Math.min(1, b.life / 0.15)); // shrink away rather than vanish
			b.mesh.visible = b.life > 0;
		}
	}

	clear() {
		for (const b of this.bits) {
			b.life = 0;
			b.mesh.visible = false;
		}
	}
}
