import { BufferGeometry, CanvasTexture, DoubleSide, Float32BufferAttribute, Group, Mesh, MeshBasicMaterial, PlaneGeometry, Vector3 } from "three";
import { clamp, lerp, smooth } from "./math";
import { canvas, finish, gameImage, lit } from "./textures";

const B = 16; // a block (units)
const LONG = 2 * B; // the bed is two blocks long, as long as the character
/** The top of the mattress above the ground (units). */
export const BED_TOP = 9;
/** Lying, the hips are this far from the foot end (units): a leg's length. */
const HIPS = 12;
/** Standing in front of the bed, the feet are this far from its middle (units): clear of its side by a little more than half a stride. */
export const BED_BACK = B / 2 + 5;
/** How far the bed reaches to the left and right of those feet (units), the pillow left. */
export const BED_LEFT = HIPS - LONG;
export const BED_RIGHT = HIPS;
const STOW_SECONDS = 0.25; // taken away, it shrinks this fast
/** The blanket lies on the bed from here to the foot end (units from the pillow's end), and hangs this far down its side. */
const BLANKET = B / 2;
const HANG = 4;
/** Over someone, its edge is this much nearer the foot end: below the shoulders. */
const TUCK = 4;
/** The far side's and the near side's rise over someone show this many rows of the picture more, the near side's hang its own. */
const SPARE = 5;
const ROWS = SPARE + B + SPARE + HANG;
/** It is a grid of cells: along the bed, the last of them down over its foot end, and across it, the last of them down its near side. */
const ALONG = 26;
const END = 4;
const ACROSS = 34;
const SIDE = 6;
/** Folding over, this many of the cells across lie before the fold and this many go around it: the same ones all along it, or its line is jagged. */
const BEFORE_FOLD = 14;
const IN_FOLD = 10;
const CURVE = 24; // points its rounded shape across the bed is worked out from
const HALF = B / 2 + 1.2; // it reaches this far from the bed's middle line, over the arms
const PUFF = 1.5; // how thick it lies on the empty bed (units)
/** Over someone: how high it lies [along it (0: its edge, 0.4: the hips, 1: the feet), units], lower where the body is. */
const OVER_BODY = [[0, 5.5], [0.15, 5.8], [0.4, 5.4], [0.82, 5.2], [0.95, 5.9], [1, 5.7]];
/** Thrown back, it lies in a roll on the far side: this much of it up to the fold (units), and the fold's radius. */
const ROLLED = 2;
const FOLD = 1.5;

/** The bed seen from above and from the side toward the viewer, the pillow left or right. Nothing else of it shows. */
interface Look {
	top: HTMLCanvasElement;
	side: HTMLCanvasElement;
}
/** The same without its blanket, and the blanket. */
interface Parts {
	bare: Look;
	blanket: HTMLCanvasElement;
}

/** Take the blanket off a picture of the bed: the sheet goes on under it. */
function parts({ top, side }: Look, pillowLeft: boolean): Parts {
	const from = pillowLeft ? BLANKET : 0, long = LONG - BLANKET;
	// One column of the sheet, clear of the pillow and its side's edge, all the way to the foot.
	const bare = ([[top, 0, B], [side, 3, HANG]] as const).map(([c, column, rows]) => {
		const under = canvas(c.width, c.height), ctx = under.getContext("2d")!;
		ctx.drawImage(c, 0, 0);
		ctx.drawImage(c, pillowLeft ? column : LONG - 1 - column, 0, 1, rows, from, 0, long, rows);
		return under;
	});
	const blanket = canvas(long, ROWS), ctx = blanket.getContext("2d")!;
	if (!pillowLeft) ctx.setTransform(-1, 0, 0, 1, long, 0); // always from the pillow to the foot
	const put = (c: HTMLCanvasElement, row: number, rows: number, at: number) => ctx.drawImage(c, from, row, long, rows, 0, at, long, rows);
	put(top, B - SPARE, SPARE, 0);
	put(top, 0, B, SPARE);
	put(top, 0, SPARE, SPARE + B);
	put(side, 0, HANG, 2 * SPARE + B);
	return { bare: { top: bare[0], side: bare[1] }, blanket };
}

/** Small folds lying in the cloth (units), x along it and z across. */
const wrinkle = (x: number, z: number) => 0.2 * Math.sin(0.55 * x + 0.35 * z + 0.9 * Math.sin(0.3 * z + 1)) + 0.12 * Math.sin(1.1 * x - 0.5 * z + 2);

/** A value from rows of [x, value], smoothly from one to the next. */
function along(rows: number[][], x: number) {
	let i = 1;
	while (i < rows.length - 1 && x > rows[i][0]) i++;
	const [a, b] = [rows[i - 1], rows[i]];
	return lerp(a[1], b[1], smooth(clamp((x - a[0]) / (b[0] - a[0]), 0, 1)));
}

/**
 * The blanket, thick and square as blocks are: puffed up on the bed, rounded a little over someone, its hem straight; thrown back, it folds
 * over on itself toward the far side, in a straight line, and lies there in a roll. Worked out anew when it moves, each cell lit by the way it faces.
 */
class Blanket {
	readonly mesh: Mesh<BufferGeometry, MeshBasicMaterial>;
	private readonly at: Float32BufferAttribute;
	private readonly light: Float32BufferAttribute;
	private readonly uv: Float32BufferAttribute;
	private readonly grid = Array.from({ length: (ALONG + 1) * (ACROSS + 1) }, () => new Vector3());
	private readonly rows = new Float32Array((ALONG + 1) * (ACROSS + 1)); // each point's row in the picture
	// The shape across the bed at one place along it: points (z, y) and how far along the cloth they are.
	private readonly z = new Float32Array(CURVE + 1);
	private readonly y = new Float32Array(CURVE + 1);
	private readonly far = new Float32Array(CURVE + 1);

	constructor() {
		const points = ALONG * ACROSS * 6, geometry = new BufferGeometry();
		geometry.setAttribute("position", (this.at = new Float32BufferAttribute(new Float32Array(points * 3), 3)));
		geometry.setAttribute("color", (this.light = new Float32BufferAttribute(new Float32Array(points * 3), 3)));
		geometry.setAttribute("uv", (this.uv = new Float32BufferAttribute(new Float32Array(points * 2), 2)));
		this.mesh = new Mesh(geometry, new MeshBasicMaterial({ vertexColors: true, side: DoubleSide }));
		this.mesh.frustumCulled = false; // its bounds are not kept
	}

	/**
	 * Shape it: thrown back by `open` (0: lying, 1: in a roll on the far side); its edge below the shoulders by `room` (0 to 1); over
	 * someone, if `lift` is given, and higher than them by lift(x), x from 0 at its edge to 1 at the foot end; `puff`: air under it (0 to 1).
	 */
	bend(pillowLeft: boolean, open: number, room: number, lift: ((x: number) => number) | null, puff: number) {
		const way = pillowLeft ? 1 : -1, start = -B + BLANKET + TUCK * room, flat = ALONG - END;
		for (let i = 0; i <= ALONG; i++) {
			const x = Math.min(1, i / flat), down = i > flat ? ((i - flat) / END) * (Math.PI / 2) : 0;
			// The hand at its edge leads, the foot end comes after.
			const o = smooth(clamp(open * 1.12 - 0.12 * x, 0, 1)), air = Math.sin(Math.PI * o);
			const cx = start + (B - start) * x, along0 = (B - BLANKET) * x;
			this.across(x, along0, lift, puff);
			const over = this.far[CURVE], hang = HANG + 0.9, all = over + hang;
			const fold = lerp(all + 0.01, ROLLED, o), radius = lerp(0.6, FOLD, o) + 1.2 * air * o, billow = 1.2 * air;
			const end = (1 - o) * (this.top() - BED_TOP + HANG) * (1 - Math.cos(down)), out = (1 - o) * 0.5 * Math.sin(down);
			// On the bed as it lies, up to the fold; s: how far along the cloth.
			const lying = (s: number) => {
				const raise = billow * smooth(clamp((s - fold + 5) / 5, 0, 1));
				if (s >= over) {
					const t = (s - over) / hang;
					return [HALF + 0.3 * t, this.y[CURVE] - (s - over) + raise];
				}
				let k = 1;
				while (k < CURVE && this.far[k] < s) k++;
				const w = clamp((s - this.far[k - 1]) / Math.max(1e-6, this.far[k] - this.far[k - 1]), 0, 1);
				return [lerp(this.z[k - 1], this.z[k], w), lerp(this.y[k - 1], this.y[k], w) + raise];
			};
			// Which way is up from the cloth there.
			const normal = (s: number) => {
				const a = lying(Math.max(0, s - 0.4)), b = lying(Math.min(all, s + 0.4)), z = b[0] - a[0], y = b[1] - a[1], n = Math.hypot(z, y) || 1;
				return [-y / n, z / n];
			};
			const turn = fold < all ? [lying(fold), normal(fold)] : null, folding = smooth(Math.min(1, 6 * o)), bent = Math.min(all, fold + Math.PI * radius);
			const lowest = Math.max(BED_TOP - HANG - 1, turn ? turn[0][1] : 0); // over the foot end it comes down no further than in front
			for (let k = 0; k <= ACROSS; k++) {
				const edge = ACROSS - SIDE, flatAt = k <= edge ? (over * k) / edge : over + (hang * (k - edge)) / SIDE;
				const after = k - BEFORE_FOLD - IN_FOLD, turned = k <= BEFORE_FOLD ? (Math.min(all, fold) * k) / BEFORE_FOLD
					: after <= 0 ? lerp(Math.min(all, fold), bent, (k - BEFORE_FOLD) / IN_FOLD) : lerp(bent, all, after / (ACROSS - BEFORE_FOLD - IN_FOLD));
				const s = lerp(flatAt, turned, folding);
				let z: number, y: number;
				if (!turn || s <= fold) [z, y] = lying(s);
				else if (s - fold < Math.PI * radius) {
					const [[z0, y0], [nz, ny]] = turn, a = (s - fold) / radius, f = radius * Math.sin(a), u = radius * (1 - Math.cos(a));
					z = z0 + ny * f + nz * u;
					y = y0 - nz * f + ny * u;
				} else {
					// Back over itself, and down behind the bed.
					const back = fold - (s - fold - Math.PI * radius), [z0, y0] = lying(Math.max(0, back)), [nz, ny] = normal(Math.max(0, back));
					z = z0 + 2 * radius * nz;
					y = y0 + 2 * radius * ny + 0.3 * Math.min(0, back);
				}
				const p = i * (ACROSS + 1) + k;
				this.grid[p].set(way * (cx + out), Math.max(y - end, Math.min(y, lowest)), z);
				const spare = clamp((over - 2 * HALF) / 2, 0, SPARE);
				this.rows[p] = s <= over + 1e-6 ? SPARE - spare + ((B + 2 * spare) * s) / over : 2 * SPARE + B + (HANG * (s - over)) / hang;
			}
		}
		this.draw(way);
	}

	/** Its rounded shape across the bed, x (0 to 1) and `at` (units) along it. */
	private across(x: number, at: number, lift: ((x: number) => number) | null, puff: number) {
		const high = (lift ? along(OVER_BODY, x) + lift(x) : PUFF * (1 - 0.35 * smooth(clamp((x - 0.9) / 0.1, 0, 1)))) + 1.6 * puff * Math.sin(Math.PI * (0.15 + 0.7 * x));
		// Square over the body and the arms beside it, a little rounder over the legs.
		const square = 2 / (lift ? lerp(8, 5, smooth(clamp((x - 0.42) / 0.28, 0, 1))) : 4), folds = lift ? 1 : 0.7;
		for (let k = 0; k <= CURVE; k++) {
			const a = Math.PI * (1 - k / CURVE), c = Math.cos(a), up = Math.sin(a);
			this.z[k] = HALF * Math.sign(c) * Math.abs(c) ** square;
			this.y[k] = BED_TOP + 0.1 + high * Math.max(0, up) ** square + folds * Math.max(0, up) * wrinkle(at, this.z[k]);
			this.far[k] = k ? this.far[k - 1] + Math.hypot(this.z[k] - this.z[k - 1], this.y[k] - this.y[k - 1]) : 0;
		}
	}

	private top() {
		return this.y[CURVE / 2];
	}

	private draw(way: number) {
		const { a, b, n } = scratch;
		let p = 0;
		for (let i = 0; i < ALONG; i++)
			for (let k = 0; k < ACROSS; k++) {
				const q = i * (ACROSS + 1) + k, corners = [q, q + 1, q + ACROSS + 1, q + ACROSS + 1, q + 1, q + ACROSS + 2];
				const [p0, p1, p2, p3] = [this.grid[q], this.grid[q + 1], this.grid[q + ACROSS + 1], this.grid[q + ACROSS + 2]];
				a.subVectors(p3, p0); // across and along
				b.subVectors(p2, p1);
				n.crossVectors(a, b).multiplyScalar(way);
				const inner = n.dot(SEEN_FROM) < 0;
				n.multiplyScalar((inner ? -1 : 1) / (n.length() || 1));
				// As blocks are lit: facing up 1, the viewer 0.8; and from the left a little, for the folds.
				const light = (0.467 + 0.667 * Math.max(0, n.dot(LIGHT))) * (inner ? 0.8 : 1); // its inner side is darker
				corners.forEach((c, j) => {
					const g = this.grid[c], first = j === 0 || j === 1 || j === 4;
					this.at.setXYZ(p, g.x, g.y, g.z);
					this.light.setXYZ(p, light, light, light);
					this.uv.setXY(p++, (i + (first ? 0 : 1)) / ALONG, 1 - this.rows[c] / ROWS);
				});
			}
		this.at.needsUpdate = this.light.needsUpdate = this.uv.needsUpdate = true;
	}
}
const scratch = { a: new Vector3(), b: new Vector3(), n: new Vector3() };
const SEEN_FROM = new Vector3(0, Math.sin(Math.PI / 9), Math.cos(Math.PI / 9));
const LIGHT = new Vector3(-0.35, 0.8, 0.5);

/** Built-in art, used until (or unless) the game's own textures are found on this PC. */
function builtInLook(pillowLeft: boolean): Look {
	const top = canvas(LONG, B), side = canvas(LONG, BED_TOP);
	const painter = (c: HTMLCanvasElement) => {
		const ctx = c.getContext("2d")!;
		if (!pillowLeft) ctx.setTransform(-1, 0, 0, 1, LONG, 0);
		return (x: number, y: number, w: number, h: number, color: string) => {
			ctx.fillStyle = color;
			ctx.fillRect(x, y, w, h);
		};
	};
	const SHEET = "#dde3e4", SHADE = "#b4bcbe", RED = "#a92b26", DARK = "#76191a", LIGHT = "#bd3d35", WOOD = "#a98650", WOOD_DARK = "#6f5530";
	let rect = painter(top);
	rect(0, 0, LONG, B, SHEET);
	rect(1, 2, 6, 12, SHADE); // the pillow, with its rim
	rect(2, 3, 4, 10, "#ffffff");
	rect(BLANKET, 0, LONG - BLANKET, B, RED);
	rect(BLANKET, 0, 1, B, DARK);
	for (const [x, y, w] of [[10, 2, 9], [12, 11, 7], [20, 6, 8], [25, 13, 6]]) rect(x, y, w, 1, LIGHT); // folds
	for (const [x, y, w] of [[10, 6, 6], [17, 9, 9], [22, 3, 8], [13, 14, 8]]) rect(x, y, w, 1, "#92211f");
	rect = painter(side);
	rect(0, 0, LONG, HANG, SHEET);
	rect(0, HANG - 1, LONG, 1, SHADE);
	rect(BLANKET, 0, LONG - BLANKET, HANG, "#9a2522");
	rect(BLANKET, HANG - 1, LONG - BLANKET, 1, DARK);
	rect(BLANKET, 0, 1, HANG, DARK);
	rect(0, 4, LONG, 2, WOOD);
	rect(0, 5, LONG, 1, WOOD_DARK);
	for (const x of [0, LONG - 3]) {
		rect(x, 6, 3, 3, WOOD);
		rect(x + 1, 6, 1, 2, WOOD_DARK);
	}
	return { top, side };
}

/** The game's red bed, put together from its block textures as its block model does. */
async function gameLook(urls: Record<string, string>, pillowLeft: boolean): Promise<Look> {
	const face = pillowLeft ? "west" : "east";
	const [headTop, footTop, headSide, footSide] = await Promise.all(["head_up", "foot_up", `head_${face}`, `foot_${face}`].map((part) => gameImage(urls, `block/red_bed_${part}`)));
	const top = canvas(LONG, B), side = canvas(LONG, BED_TOP);
	const tops = top.getContext("2d")!, sides = side.getContext("2d")!;
	[headTop, footTop].forEach((image, i) => {
		// The textures have the head end up: turn it to the left or the right.
		const left = pillowLeft === (i === 0) ? 0 : B;
		tops.setTransform(0, pillowLeft ? -1 : 1, pillowLeft ? 1 : -1, 0, pillowLeft ? left : left + B, pillowLeft ? B : 0);
		tops.drawImage(image, 0, 0, B, B);
	});
	[headSide, footSide].forEach((image, i) => {
		// The side is rows 7 to 12; below it only the leg at the bed's end is this face's (the rest are the legs' other faces).
		const left = pillowLeft === (i === 0) ? 0 : B, leg = left ? B - 3 : 0, texel = image.width / B;
		sides.drawImage(image, 0, 7 * texel, B * texel, 6 * texel, left, 0, B, 6);
		sides.drawImage(image, leg * texel, 13 * texel, 3 * texel, 3 * texel, left + leg, 6, 3, 3);
	});
	return { top, side };
}

/** A bed standing across the screen behind the feet of a character that faces the viewer, the hips' place on it right behind them. */
export class Bed {
	/** In world space: add to the scene. */
	readonly group = new Group();
	private readonly inner = new Group(); // around the bed's middle: it shrinks away there
	private readonly top = lit(1);
	private readonly side = lit(0.8);
	private readonly blanket = new Blanket();
	private looks = { left: parts(builtInLook(true), true), right: parts(builtInLook(false), false) };
	private pillowLeft = true;
	private stowing = -1; // time into shrinking away; -1: not
	private open = 0; // how far the blanket is thrown back, now and at the last update
	private openBefore = 0;
	private puff = 0; // the air under it coming down, which then goes out slowly

	constructor() {
		const top = new Mesh(new PlaneGeometry(LONG, B).rotateX(-Math.PI / 2), this.top);
		top.position.y = BED_TOP;
		const side = new Mesh(new PlaneGeometry(LONG, BED_TOP), this.side);
		side.position.set(0, BED_TOP / 2, B / 2);
		this.side.alphaTest = 0.5; // between the legs
		// Its shadow shows between the legs.
		const shadow = new Mesh(new PlaneGeometry(LONG, B).rotateX(-Math.PI / 2), new MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.22, depthWrite: false }));
		shadow.position.y = 0.05;
		this.inner.add(shadow, top, side, this.blanket.mesh);
		this.group.add(this.inner);
		this.group.visible = false;
		this.dress();
	}

	/** Switch to the game's own textures (data URLs from the host). If one is missing or broken, this rejects naming it and the built-in art stays. */
	async useGameTextures(urls: Record<string, string>) {
		const [left, right] = await Promise.all([gameLook(urls, true), gameLook(urls, false)]);
		this.looks = { left: parts(left, true), right: parts(right, false) };
		this.dress();
	}

	/** It stands there, and is not being taken away. */
	get out() {
		return this.group.visible && this.stowing < 0;
	}

	/** Put it down behind feet at (x, y) in world space, on ground that leans by `tilt`. */
	lay(x: number, y: number, tilt: number, pillowLeft: boolean) {
		this.stowing = -1;
		this.pillowLeft = pillowLeft;
		this.dress();
		this.inner.position.set(((BED_LEFT + BED_RIGHT) / 2) * (pillowLeft ? 1 : -1), 0, -BED_BACK);
		this.inner.scale.setScalar(1);
		this.group.rotation.x = tilt;
		this.group.visible = true;
		this.openBefore = this.puff = 0;
		this.cover(0, 0);
		this.follow(x, y);
	}

	/** Move the blanket (see Blanket.bend). */
	cover(open: number, room: number, lift: ((x: number) => number) | null = null) {
		this.open = open;
		this.blanket.bend(this.pillowLeft, open, room, lift, this.puff);
	}

	/** The feet are here now: the window under them carries the bed along too. */
	follow(x: number, y: number) {
		if (this.stowing < 0) this.group.position.set(x, y, 0);
	}

	/** Shrink it away where it is, or take it away at once. */
	stow(atOnce: boolean) {
		if (atOnce) this.group.visible = false;
		else if (this.out) this.stowing = 0;
	}

	update(dt: number) {
		if (!this.group.visible) return;
		const air = Math.min(1, (0.8 * Math.max(0, this.openBefore - this.open)) / dt);
		this.puff += (air - this.puff) * (1 - Math.exp(-(air > this.puff ? 10 : 2.5) * dt));
		this.openBefore = this.open;
		if (this.stowing < 0) return;
		this.stowing += dt;
		const k = 1 - this.stowing / STOW_SECONDS;
		this.inner.scale.setScalar(Math.max(0, k));
		if (k <= 0) this.group.visible = false;
	}

	private dress() {
		const look = this.pillowLeft ? this.looks.left : this.looks.right;
		for (const [material, art] of [[this.top, look.bare.top], [this.side, look.bare.side], [this.blanket.mesh.material, look.blanket]] as const) {
			material.map?.dispose();
			material.map = finish(new CanvasTexture(art));
			material.needsUpdate = true;
		}
	}
}
