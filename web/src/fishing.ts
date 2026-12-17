import { BoxGeometry, BufferGeometry, CanvasTexture, Float32BufferAttribute, Group, Line, LineBasicMaterial, Mesh, MeshBasicMaterial, Object3D, PlaneGeometry, Sprite, SpriteMaterial, Vector3 } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { artFromImage, Crumbs, FISH, ItemArt, itemMesh, ROD } from "./items";
import { canvas, finish, gameImage, lit } from "./textures";

/** Seat height of the stair-block chair, in world units (a block is 16). */
export const SEAT = 8;
const B = 16;
/** World units per texel. The built-in rod is 1 px thick; the game's is 2 px, so smaller texels keep it about a block long. */
const ROD_TEXEL = 1.4;
const GAME_ROD_TEXEL = 1;
const FISH_TEXEL = 0.8;
const GAME_FISH_TEXEL = 0.6;
const CSS_PX = 1 / 3; // one CSS px in world units
const SPLASH: ItemArt = { rows: [], colors: { a: "#5a8cf0", b: "#e8f2ff", c: "#3b6fd8" } };
/** The game's plains colors for the grey grass and water textures. */
const GRASS_TINT = "#91bd59";
const WATER_TINT = "#3f76e4";
const WATER_FRAME_SECONDS = 0.1;
const STOW_SECONDS = 0.25; // fishing cut short, what is out shrinks away this fast

/**
 * The pond island in its ground frame (x right, z toward the viewer, top at y = 0), in world units:
 * 5 x 4 grass blocks. The chair cell is the back row's middle, under the feet of a character facing the viewer; its
 * center is Z0 from them, as the chair sits 2 units behind the hips. The 2 x 2 water is right in front of it, half a
 * cell toward the rod hand (the viewer's left).
 */
const COLS = 5, ROWS = 4, FEET_COL = 2, Z0 = -2;
const WATER_Y = -2; // water fills 14/16 of a block
const isWater = (c: number, r: number) => (c === 1 || c === 2) && (r === 1 || r === 2);
const cellX = (c: number) => (c - FEET_COL) * B;
const cellZ = (r: number) => Z0 + r * B;
const POOL_X = cellX(1.5), POOL_Z = cellZ(1.5); // the water's middle
export const ISLAND = { left: cellX(0) - B / 2, right: cellX(COLS - 1) + B / 2, far: cellZ(0) - B / 2, near: cellZ(ROWS - 1) + B / 2, depth: B };
/** Parts laid one at a time: each grass block, then the water. */
export const POND_PARTS = COLS * ROWS - 4 + 1;

/** A fixed scatter, so the built-in grass, water and wood look the same every time. */
const noise = (x: number, y: number) => (((x * 73856093) ^ (y * 19349663)) >>> 0) % 97;

function tile(paint: (x: number, y: number, n: number) => string) {
	const c = canvas(16, 16);
	const ctx = c.getContext("2d")!;
	for (let y = 0; y < 16; y++)
		for (let x = 0; x < 16; x++) {
			ctx.fillStyle = paint(x, y, noise(x + 3, y + 7));
			ctx.fillRect(x, y, 1, 1);
		}
	return c;
}

/** Built-in art, used until (or unless) the game's own textures are found on this PC. */
function builtInLooks(): Looks {
	const dirt = (n: number) => (n % 5 === 0 ? "#6b4a2b" : n % 7 === 0 ? "#8a6440" : "#7a5533");
	const grass = (n: number) => (n % 6 === 0 ? "#4a8030" : n % 9 === 0 ? "#6fb247" : "#5d9e3a");
	const planks = tile((x, y, n) => (y % 4 === 3 || x === (Math.floor(y / 4) % 2 ? 4 : 11) ? "#7d5a32" : n % 7 === 0 ? "#96703f" : n % 11 === 0 ? "#bb9157" : "#a87f4c"));
	return {
		top: tile((_x, _y, n) => grass(n)),
		side: tile((x, y, n) => (y < 3 || (y === 3 && noise(x, 1) % 3 === 0) ? grass(n) : dirt(n))),
		dirt: tile((_x, _y, n) => dirt(n)),
		water: tile((x, y, n) => ((x + 3 * y) % 13 === 0 ? "#7aa6f7" : n % 9 === 0 ? "#3466cc" : "#3b6fd8")),
		waterOpacity: 0.82,
		planks,
		rod: ROD,
		fish: FISH,
		hook: null,
	};
}

interface Looks {
	top: HTMLCanvasElement;
	side: HTMLCanvasElement;
	dirt: HTMLCanvasElement;
	/** One or more 16 x 16 frames stacked from the top. */
	water: HTMLCanvasElement;
	/** On top of the texture's own transparency. */
	waterOpacity: number;
	planks: HTMLCanvasElement;
	rod: ItemArt;
	fish: ItemArt;
	/** The bobber, drawn facing the viewer; null: the built-in red and white bobber. */
	hook: HTMLCanvasElement | null;
}

/** The game texture paths (under assets/minecraft/textures, no .png) the host reads from the game. */
const GAME = {
	top: "block/grass_block_top",
	side: "block/grass_block_side",
	overlay: "block/grass_block_side_overlay",
	dirt: "block/dirt",
	water: "block/water_still",
	planks: "block/oak_planks",
	rod: "item/fishing_rod_cast",
	hook: "entity/fishing/fishing_hook",
	fish: "item/cod",
};

/** The image drawn on a canvas, multiplied by a color where it is not transparent. */
function tinted(image: HTMLImageElement, color: string | null) {
	const c = canvas(image.width, image.height);
	const ctx = c.getContext("2d")!;
	ctx.drawImage(image, 0, 0);
	if (color) {
		ctx.globalCompositeOperation = "multiply";
		ctx.fillStyle = color;
		ctx.fillRect(0, 0, c.width, c.height);
		ctx.globalCompositeOperation = "destination-in"; // keep the image's own transparency
		ctx.drawImage(image, 0, 0);
	}
	return c;
}

/** Square tops for these cells at height y, each with the whole texture (0..1). */
function cellTops(cells: [number, number][], y: number) {
	const parts = cells.map(([c, r]) => {
		const g = new PlaneGeometry(B, B);
		g.rotateX(-Math.PI / 2);
		g.translate(cellX(c), y, cellZ(r));
		return g;
	});
	const merged = mergeGeometries(parts);
	parts.forEach((p) => p.dispose());
	return merged;
}

/** What the character fishes with. The character moves the parts; this class builds and draws them. */
export class FishingGear {
	/** Pond, bobber, line, splash and the caught fish, in world space: add to the scene. */
	readonly props = new Group();
	/** The stair-block chair, in the character's space: seat under the hips, back behind them. Grows from the floor. */
	readonly chair = new Group();
	/** The rod, for the right hand: points forward and up; rotation.y turns it to a side, then rotation.x tilts it (negative: up). */
	readonly rod = new Group();
	readonly rodTip = new Object3D();
	readonly bobber = new Group();
	readonly fish = new Group();
	private readonly island = new Group();
	private readonly blocks: Mesh[] = []; // grass, far row first, left to right
	private readonly water = new Group(); // bed and surface
	private readonly middle = new Group();
	// Grass faces: +x, -x, +y, -y, +z, -z. Only the top and the faces toward the viewer are drawn.
	private readonly grass = [0.6, 0.6, 1, 0.5, 0.8, 0.8].map(lit);
	// The chair turns with the character, who fishes facing the viewer: lit like the grass.
	private readonly wood = [0.6, 0.6, 1, 0.5, 0.8, 0.8].map(lit);
	private readonly bed = lit(0.6);
	private readonly surface = new MeshBasicMaterial({ transparent: true, depthWrite: false });
	private readonly lines: Line[];
	private readonly splash = new Crumbs(12);
	private parts = 0;
	private stowing = -1; // time into shrinking away; -1: not
	private chairHome: Object3D | null = null;
	private waterFrames = 1;
	private waterFrame = 0;
	private waterTime = 0;

	constructor() {
		// One block: just its top and its face toward the viewer.
		const block = new BoxGeometry(B, B, B);
		block.groups = block.groups.filter((g) => g.materialIndex === 2 || g.materialIndex === 4);
		for (let r = 0; r < ROWS; r++)
			for (let c = 0; c < COLS; c++) {
				if (isWater(c, r)) continue;
				const m = new Mesh(block, this.grass);
				m.position.set(cellX(c), -B / 2, cellZ(r));
				this.blocks.push(m);
			}
		const pool: [number, number][] = [[1, 1], [2, 1], [1, 2], [2, 2]];
		this.water.add(new Mesh(cellTops(pool, -B + 0.01), this.bed), new Mesh(cellTops(pool, WATER_Y), this.surface));
		// Blocks and water hang from the island's middle, so the island shrinks away as one piece.
		const middle = [(ISLAND.left + ISLAND.right) / 2, -B / 2, (ISLAND.far + ISLAND.near) / 2] as const;
		const inner = new Group();
		inner.position.set(-middle[0], -middle[1], -middle[2]);
		inner.add(...this.blocks, this.water);
		this.middle.position.set(...middle);
		this.middle.add(inner);
		this.island.add(this.middle);

		const seat = new Mesh(new BoxGeometry(16, SEAT, 16), this.wood);
		seat.position.set(0, SEAT / 2, -2);
		const back = new Mesh(new BoxGeometry(16, SEAT, 8), this.wood);
		back.position.set(0, SEAT * 1.5, -6);
		this.chair.add(seat, back);

		// The line in dark and light side by side, so it shows on any wallpaper.
		const geometry = new BufferGeometry();
		geometry.setAttribute("position", new Float32BufferAttribute(new Float32Array(6), 3));
		this.lines = ["#262626", "#e0e0e0"].map((color, i) => {
			const line = new Line(geometry, new LineBasicMaterial({ color }));
			line.position.x = i * CSS_PX;
			line.frustumCulled = false; // its ends move every frame
			return line;
		});
		this.props.add(this.island, this.bobber, this.fish, ...this.lines, this.splash.group);
		this.useLooks(builtInLooks());
		this.hideAll();
	}

	/** Switch to the game's own textures (data URLs from the host). If one is missing or broken, this rejects naming it and the built-in art stays. */
	async useGameTextures(urls: Record<string, string>) {
		const [top, side, overlay, dirt, water, planks, rod, hook, fish] = await Promise.all(Object.values(GAME).map((path) => gameImage(urls, path)));
		const sides = tinted(side, null);
		sides.getContext("2d")!.drawImage(tinted(overlay, GRASS_TINT), 0, 0);
		this.useLooks({
			top: tinted(top, GRASS_TINT),
			side: sides,
			dirt: tinted(dirt, null),
			water: tinted(water, WATER_TINT),
			waterOpacity: 1,
			planks: tinted(planks, null),
			rod: artFromImage(rod),
			fish: artFromImage(fish),
			hook: tinted(hook, null),
		});
	}

	/** Place the island with the chair cell under the feet at (x, y) in world space, tilted like the character. */
	placePond(x: number, y: number, tilt: number) {
		if (this.stowing >= 0) this.hideAll();
		this.island.position.set(x, y, 0);
		this.island.rotation.x = tilt;
		this.island.updateMatrixWorld();
	}

	/** Show this many parts, 0 to POND_PARTS: the grass blocks one by one, the water last. */
	setParts(n: number) {
		if (n === this.parts) return;
		this.parts = n;
		this.island.visible = n > 0;
		this.blocks.forEach((b, i) => (b.visible = i < n));
		this.water.visible = n > this.blocks.length;
	}

	/** Where part i (see setParts) is, in the island's frame from the feet: the top of the block, or the water's middle. */
	partAt(i: number, out: Vector3) {
		const b = this.blocks[i];
		return b ? out.set(b.position.x, 0, b.position.z) : out.set(POOL_X, WATER_Y, POOL_Z);
	}

	/** A random point on the rod's side of the water (the line then clears the legs), in world space: where the bobber lands. */
	waterSpot(out: Vector3) {
		const x0 = cellX(1) - B / 2 + 6, x1 = cellX(2) - 4;
		const z0 = cellZ(1) - B / 2 + 6, z1 = cellZ(2) + B / 2 - 6;
		out.set(x0 + Math.random() * (x1 - x0), WATER_Y, z0 + Math.random() * (z1 - z0));
		return this.island.localToWorld(out);
	}

	/** The water's frames and the splash. */
	update(dt: number) {
		this.splash.update(dt);
		if (this.stowing >= 0) {
			this.stowing += dt;
			const k = Math.max(0, 1 - this.stowing / STOW_SECONDS);
			for (const o of [this.rod, this.chair, this.bobber, this.fish]) o.scale.setScalar(Math.min(o.scale.x, k));
			this.middle.scale.setScalar(k);
			if (k <= 0) this.hideAll();
		}
		if (!this.water.visible || this.waterFrames < 2) return;
		this.waterTime += dt;
		if (this.waterTime < WATER_FRAME_SECONDS) return;
		this.waterTime %= WATER_FRAME_SECONDS;
		this.waterFrame = (this.waterFrame + 1) % this.waterFrames;
		this.surface.map!.offset.y = 1 - (this.waterFrame + 1) / this.waterFrames;
	}

	/** The fishing line from a to b, or none. */
	setLine(a: Vector3 | null, b?: Vector3) {
		for (const line of this.lines) line.visible = !!a;
		if (!a || !b) return;
		const p = this.lines[0].geometry.getAttribute("position") as Float32BufferAttribute;
		p.setXYZ(0, a.x, a.y, a.z);
		p.setXYZ(1, b.x, b.y, b.z);
		p.needsUpdate = true;
	}

	splashAt(p: Vector3, count: number) {
		for (let i = 0; i < count; i++) this.splash.spawn(SPLASH, p.x, p.y, p.z);
	}

	/** Fishing is over: shrink away what is still out, where it is (the chair stays on the ground if the character is
	 * picked up), then hide it all; or all at once. */
	stow(atOnce: boolean) {
		this.setLine(null);
		if (atOnce || !(this.parts > 0 || this.chair.visible || this.rod.visible || this.bobber.visible || this.fish.visible)) {
			this.hideAll();
			return;
		}
		this.stowing = 0;
		if (this.chair.parent !== this.props) this.chairHome = this.chair.parent;
		if (this.chair.visible) this.props.attach(this.chair);
	}

	/** Everything away at once. */
	private hideAll() {
		this.stowing = -1;
		if (this.chairHome && this.chair.parent !== this.chairHome) {
			this.chairHome.add(this.chair);
			this.chair.position.set(0, 0, 0);
			this.chair.rotation.set(0, 0, 0);
		}
		for (const o of [this.middle, this.bobber]) o.scale.setScalar(1);
		this.parts = -1;
		this.setParts(0);
		this.chair.visible = false;
		this.rod.visible = false;
		this.rod.rotation.set(0, 0, 0);
		this.bobber.visible = false;
		this.fish.visible = false;
		this.setLine(null);
		this.splash.clear();
	}

	private useLooks(l: Looks) {
		const tex = (c: HTMLCanvasElement) => finish(new CanvasTexture(c));
		const top = tex(l.top), side = tex(l.side), dirt = tex(l.dirt), planks = tex(l.planks), water = tex(l.water);
		for (const m of [...this.grass, ...this.wood, this.bed, this.surface]) m.map?.dispose();
		this.grass.forEach((m, i) => (m.map = i === 2 ? top : i === 3 ? dirt : side));
		this.wood.forEach((m) => (m.map = planks));
		this.bed.map = dirt;
		this.waterFrames = Math.max(1, Math.round(l.water.height / l.water.width));
		this.waterFrame = 0;
		water.repeat.set(1, 1 / this.waterFrames);
		water.offset.y = 1 - 1 / this.waterFrames;
		this.surface.map = water;
		this.surface.opacity = l.waterOpacity;
		for (const m of [...this.grass, ...this.wood, this.bed, this.surface]) m.needsUpdate = true;

		this.rod.clear();
		this.rod.add(this.rodParts(l.rod, l.rod === ROD ? ROD_TEXEL : GAME_ROD_TEXEL));
		this.fish.clear();
		this.fish.add(itemMesh(l.fish, l.fish === FISH ? FISH_TEXEL : GAME_FISH_TEXEL));
		this.bobber.clear();
		if (l.hook) {
			// Like the game: a flat picture always facing the viewer, the float above the water and the hook below.
			const sprite = new Sprite(new SpriteMaterial({ map: tex(l.hook), alphaTest: 0.5 }));
			sprite.scale.set(B / 2, B / 2, 1);
			this.bobber.add(sprite);
		} else {
			const red = new Mesh(new BoxGeometry(1.6, 1, 1.6), new MeshBasicMaterial({ color: "#d9262e" }));
			red.position.y = 0.5;
			const white = new Mesh(new BoxGeometry(1.6, 1, 1.6), new MeshBasicMaterial({ color: "#f2f2f2" }));
			white.position.y = -0.5;
			this.bobber.add(red, white);
		}
	}

	/** The rod art is a diagonal from the grip (lowest pixel) to the tip (highest): hold it two texels up from the grip, pointing forward. */
	private rodParts(art: ItemArt, t: number) {
		const h = art.rows.length, w = Math.max(...art.rows.map((r) => r.length));
		const at = (x: number, y: number) => new Vector3((x - (w - 1) / 2) * t, ((h - 1) / 2 - y) * t, 0);
		let grip = [0, -1], tip = [0, h];
		art.rows.forEach((row, y) =>
			[...row].forEach((ch, x) => {
				if (ch === ".") return;
				if (y > grip[1] || (y === grip[1] && x < grip[0])) grip = [x, y];
				if (y < tip[1] || (y === tip[1] && x > tip[0])) tip = [x, y];
			}),
		);
		const mesh = itemMesh(art, t);
		mesh.position.copy(at(grip[0] + 2, grip[1] - 2)).negate();
		this.rodTip.position.copy(at(tip[0], tip[1]));
		mesh.add(this.rodTip);
		const turn = new Group();
		turn.rotation.y = -Math.PI / 2;
		turn.add(mesh);
		return turn;
	}
}
