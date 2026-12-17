import type { Action } from "./character";

// The action wheel: a ring of 8 buttons around the character, one per action. Sizes in CSS px from the wheel's center.
const HOLE = 66;
const RING = 150;
const REACH = 158; // a press a little outside the ring still counts for the button it is nearest
const GAP = 1.5; // half the gap drawn between two buttons; the gap itself belongs to them too
const FACE = 107; // the middle of each button's picture and words
const EDGE = 4; // the ring keeps this far from the screen's edges

/** Clockwise from the top. Pictures: original 12×12 pixel art in the button's text color. */
const ITEMS: { action: Action; label: string; art: string[] }[] = [
	{ action: "jump", label: "점프", art: ["............", ".....##.....", "....####....", "...######...", "..########..", ".....##.....", ".....##.....", ".....##.....", "............", "..########..", "............", "............"] },
	{ action: "wave", label: "손\n흔들기", art: ["............", "...#.#.#....", "...#.#.#.#..", "...#.#.#.#..", "...#######..", ".#.#######..", ".#########..", "..########..", "...######...", "....####....", "....####....", "............"] },
	{ action: "swing", label: "팔\n휘두르기", art: ["............", ".........##.", "........###.", ".......###..", "......###...", ".#...###....", ".##.###.....", "..####......", "...###......", "..#..##.....", ".#..........", "............"] },
	{ action: "nod", label: "끄덕이기", art: ["............", "..######....", "..######.#..", "..#.##.#.#..", "..######.#..", "..##..##.#..", "..######.#..", ".......#####", "........###.", ".........#..", "............", "............"] },
	{ action: "crouch", label: "웅크리기", art: ["............", "..########..", "............", ".....##.....", ".....##.....", ".....##.....", "..########..", "...######...", "....####....", ".....##.....", "............", "............"] },
	{ action: "sleep", label: "잠자기", art: ["............", ".######.....", ".....#......", "....#.......", "...#........", ".######.....", ".......####.", ".........#..", "........#...", ".......####.", "............", "............"] },
	{ action: "eat", label: "먹기", art: ["............", ".......##...", "......####..", ".....#####..", "....######..", "...#######..", "...######...", "...#####....", "..#.###.....", ".##.........", "##..........", "............"] },
	{ action: "fish", label: "낚시", art: ["............", ".........##.", "........##..", ".......##.#.", "......##..#.", ".....##...#.", "....##....#.", "...##.....#.", "..##....#.#.", ".##.....##..", "............", "............"] },
];
const SLICE = (2 * Math.PI) / ITEMS.length;

/** The corners of button i's slice of a ring from r0 to r1, `gap` in from each side: around the outside, then back along the inside. */
function slice(i: number, r0: number, r1: number, gap: number) {
	const points: [number, number][] = [];
	for (const [r, dir] of [[r1, 1], [r0, -1]])
		for (let k = -8; k <= 8; k++) {
			const a = i * SLICE + (dir * k * (SLICE / 2 - Math.asin(gap / r))) / 8; // 0: straight up
			points.push([r * Math.sin(a), -r * Math.cos(a)]);
		}
	return points;
}

export class Wheel {
	private readonly buttons: HTMLButtonElement[];
	private center = { x: 0, y: 0 };

	/** Fill `el` (a hidden, zero-size element) with the buttons; `choose` hears which one was clicked, `closed` that the wheel went away. */
	constructor(private readonly el: HTMLElement, choose: (action: Action) => void, private readonly closed: () => void) {
		this.buttons = ITEMS.map(({ action, label, art }, i) => {
			const hit = slice(i, HOLE, REACH, 0), left = Math.min(...hit.map((p) => p[0])), top = Math.min(...hit.map((p) => p[1]));
			const at = (points: [number, number][], unit: string) => points.map(([x, y]) => `${(x - left).toFixed(2)}${unit} ${(y - top).toFixed(2)}${unit}`).join(",");
			const pixels = art.flatMap((row, y) => [...row].map((c, x) => (c === "#" ? `M${x} ${y}h1v1h-1z` : ""))).join("");
			const b = document.createElement("button");
			b.type = "button";
			b.style.cssText = `left:${left}px;top:${top}px;width:${Math.max(...hit.map((p) => p[0])) - left}px;height:${Math.max(...hit.map((p) => p[1])) - top}px;clip-path:polygon(${at(hit, "px")})`;
			b.innerHTML = `<svg class="slice" aria-hidden="true"><polygon points="${at(slice(i, HOLE, RING, GAP), "")}"/></svg>
				<span style="left:${FACE * Math.sin(i * SLICE) - left}px;top:${-FACE * Math.cos(i * SLICE) - top}px"><svg class="art" viewBox="0 0 12 12" aria-hidden="true"><path d="${pixels}"/></svg>${label}</span>`;
			b.addEventListener("click", () => {
				this.close();
				choose(action);
			});
			return b;
		});
		el.append(...this.buttons);
		el.addEventListener("mousedown", (e) => e.preventDefault()); // a click never takes the keyboard focus, as over the character
	}

	get isOpen() {
		return !this.el.hidden;
	}

	/** The square the wheel takes, [x, y, w, h]; null when closed. */
	get rect(): number[] | null {
		return this.isOpen ? [this.center.x - REACH, this.center.y - REACH, 2 * REACH, 2 * REACH] : null;
	}

	/** Open around (x, y), moved to keep the whole ring on screen; the actions `can` refuses are greyed out. */
	open(x: number, y: number, can: (action: Action) => boolean) {
		const fit = (v: number, size: number) => Math.round(Math.max(RING + EDGE, Math.min(size - RING - EDGE, v)));
		this.center = { x: fit(x, innerWidth), y: fit(y, innerHeight) };
		this.el.style.left = `${this.center.x}px`;
		this.el.style.top = `${this.center.y}px`;
		ITEMS.forEach(({ action }, i) => (this.buttons[i].disabled = !can(action)));
		this.el.hidden = false;
	}

	/** Close it; whether it was open. */
	close() {
		if (!this.isOpen) return false;
		this.el.hidden = true;
		this.closed();
		return true;
	}
}
