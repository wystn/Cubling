export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** From 0 to 1 as t goes from 0 to 1, starting and ending at rest. */
export const smooth = (t: number) => t * t * (3 - 2 * t);
/** A random number from a to b. */
export const between = (a: number, b: number) => a + Math.random() * (b - a);

/** A value that follows its goal like a critically damped spring: it speeds up and slows down smoothly, never overshooting. */
export class Spring {
	x = 0;
	v = 0;
	/** Move toward `goal` for dt; `rate` (1/s) sets how fast. */
	follow(goal: number, rate: number, dt: number) {
		const off = this.x - goal, j = this.v + off * rate, e = Math.exp(-rate * dt);
		this.x = goal + e * (off + j * dt);
		this.v = e * (this.v - j * rate * dt);
		return this.x;
	}
}

/** Into `out`, the values of `keys` at time t, reaching `size` times as far from the first row. */
export function keyed(keys: number[][], t: number, size: number, out: number[]) {
	let i = 1;
	while (i < keys.length - 1 && t >= keys[i][0]) i++;
	const a = keys[i - 1], b = keys[i], h = b[0] - a[0], u = clamp((t - a[0]) / h, 0, 1), u2 = u * u, u3 = u2 * u;
	for (let j = 1; j < a.length; j++) {
		// Cubic Hermite between the two rows, with their slopes.
		const y = (2 * u3 - 3 * u2 + 1) * a[j] + (u3 - 2 * u2 + u) * h * slope(keys, i - 1, j) + (3 * u2 - 2 * u3) * b[j] + (u3 - u2) * h * slope(keys, i, j);
		out[j - 1] = keys[0][j] + (y - keys[0][j]) * size;
	}
	return out;
}

/** The slope of value j at row i: none at the first and last rows or where the value turns back, else a weighted harmonic
 * mean of the slopes either side (monotone cubic interpolation: no overshoot between rows). */
function slope(keys: number[][], i: number, j: number) {
	if (i === 0 || i === keys.length - 1) return 0;
	const h0 = keys[i][0] - keys[i - 1][0], h1 = keys[i + 1][0] - keys[i][0];
	const d0 = (keys[i][j] - keys[i - 1][j]) / h0, d1 = (keys[i + 1][j] - keys[i][j]) / h1;
	if (d0 * d1 <= 0) return 0;
	const w0 = 2 * h1 + h0, w1 = h1 + 2 * h0;
	return (w0 + w1) / (w0 / d0 + w1 / d1);
}
