// Health shown as 10 hearts in an original 7×7 pixel design. Full hearts are filled, empty ones are hollow,
// so they differ in shape, not only in color. No backing: each heart has a dark outline, so it shows on any desktop.
const HEART = [".XX.XX.", "XXXXXXX", "XXXXXXX", "XXXXXXX", ".XXXXX.", "..XXX..", "...X..."];
const PITCH = 10; // 7 px heart, 1 px outline on each side, 1 px gap
export const HEARTS_WIDTH = 10 * PITCH - 1;
export const HEARTS_HEIGHT = HEART.length + 2;

const inside = (x: number, y: number) => HEART[y]?.[x] === "X";
const touchesOutside = (x: number, y: number) => [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => !inside(x + dx, y + dy));
const touchesInside = (x: number, y: number) => [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => inside(x + dx, y + dy));

// Contrast: the outline is 3:1 or more against any desktop at #595959 or lighter; on darker ones the red (6.4:1)
// and the grey ring (9.7:1) stand out from the outline instead.
const OUTLINE = "#000000";
const RED = "#ff4d55";
const SHINE = "#ffc2c5";
const RING = "#b0b0b0";

/** Draw hp (0 to 20, two per heart) as hearts: full, half (left side filled) or empty. */
export function drawHearts(canvas: HTMLCanvasElement, hp: number) {
	const ctx = canvas.getContext("2d")!;
	ctx.clearRect(0, 0, canvas.width, canvas.height);
	for (let i = 0; i < 10; i++) {
		const fill = Math.min(2, Math.max(0, hp - i * 2)); // 0 empty, 1 half, 2 full
		for (let y = -1; y <= HEART.length; y++)
			for (let x = -1; x <= 7; x++) {
				let color: string | null;
				if (!inside(x, y)) color = touchesInside(x, y) ? OUTLINE : null;
				else if (fill === 2 || (fill === 1 && x < 4)) color = x === 1 && y === 1 ? SHINE : RED;
				else color = touchesOutside(x, y) ? RING : null;
				if (!color) continue;
				ctx.fillStyle = color;
				ctx.fillRect(i * PITCH + x + 1, y + 1, 1, 1);
			}
	}
}
