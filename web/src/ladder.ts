import { CanvasTexture, Group, Mesh, MeshBasicMaterial, PlaneGeometry } from "three";
import { finish, gameImage } from "./textures";

const B = 16; // a block (units)
const BEHIND = -9; // behind the climber, whose arms reach this far forward (units)
const STOW_SECONDS = 0.04; // taken away, a block goes this often

/** Built-in art, used until (or unless) the game's own texture is found on this PC. */
function builtInArt() {
	const c = document.createElement("canvas");
	c.width = c.height = B;
	const ctx = c.getContext("2d")!;
	const rect = (x: number, y: number, w: number, h: number, color: string) => {
		ctx.fillStyle = color;
		ctx.fillRect(x, y, w, h);
	};
	for (const x of [1, 12]) {
		rect(x, 0, 3, B, "#8a6638");
		rect(x, 0, 1, B, "#a9804a");
	}
	for (const y of [2, 7, 12]) {
		rect(1, y, 14, 2, "#b48a52");
		rect(1, y + 1, 14, 1, "#7a5830");
	}
	return c;
}

/** A ladder standing on the ground, facing the viewer, laid and taken away block by block. */
export class Ladder {
	/** In world space: add to the scene. */
	readonly group = new Group();
	private readonly blocks: Mesh[] = []; // lowest first
	private readonly shape = new PlaneGeometry(B, B);
	private readonly look = new MeshBasicMaterial({ map: finish(new CanvasTexture(builtInArt())), alphaTest: 0.5 });
	private count = 0;
	private stowing = -1; // s since the last block went; -1: not being taken away

	/** The game's own texture (data URLs from the host); rejects naming it when it does not load, and the built-in art stays. */
	async useGameTexture(urls: Record<string, string>) {
		const image = await gameImage(urls, "block/ladder");
		const c = document.createElement("canvas");
		c.width = c.height = B;
		c.getContext("2d")!.drawImage(image, 0, 0, B, B);
		this.look.map!.dispose();
		this.look.map = finish(new CanvasTexture(c));
	}

	/** Get ready to lay `count` blocks up from (x, y) in world space, on ground that leans by `tilt`. */
	begin(x: number, y: number, tilt: number, count: number) {
		while (this.blocks.length < count) {
			const m = new Mesh(this.shape, this.look);
			m.position.set(0, (this.blocks.length + 0.5) * B, BEHIND);
			this.blocks.push(m);
			this.group.add(m);
		}
		for (const b of this.blocks) b.visible = false;
		this.group.position.set(x, y, 0);
		this.group.rotation.x = tilt;
		this.count = count;
		this.stowing = -1;
	}

	/** Show this many of the blocks, the lowest first or the highest first. */
	lay(n: number, fromTop: boolean) {
		for (let i = 0; i < this.count; i++) this.blocks[i].visible = fromTop ? i >= this.count - n : i < n;
	}

	/** How many of the blocks show. */
	get laid() {
		return this.blocks.filter((b) => b.visible).length;
	}

	/** Take it away, the highest block first; or all at once. */
	stow(atOnce: boolean) {
		if (atOnce) for (const b of this.blocks) b.visible = false;
		else this.stowing = 0;
	}

	/** Some of it is still there. */
	get out() {
		return this.laid > 0;
	}

	update(dt: number) {
		if (this.stowing < 0) return;
		for (this.stowing += dt; this.stowing >= STOW_SECONDS; this.stowing -= STOW_SECONDS) {
			const top = this.blocks.filter((b) => b.visible).pop();
			if (!top) {
				this.stowing = -1;
				return;
			}
			top.visible = false;
		}
	}
}
