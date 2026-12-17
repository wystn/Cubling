import type { SkinObject } from "skinview3d";
import { between, clamp, smooth } from "./math";

/** Each motion gets its own spring feel within these: natural frequency (rad/s) and damping ratio (under 1 overshoots). */
const FEEL_W = [9, 14] as const;
const FEEL_Z = [0.3, 0.55] as const;
/** Springs are stepped at most this long at a time (s), so a slow frame stays steady. */
const STEP = 0.01;

/** Where the springs pull each joint, added to the state's own angle (rad): arms forward and out, legs forward and out
 * ([right, left] each), and the head down. Out is away from the body on either side; back and in are negative. */
interface Aim {
	armFwd: [number, number];
	armOut: [number, number];
	legFwd?: [number, number];
	legOut?: [number, number];
	head?: number;
}

// The joints in the order of the spring arrays: [part, axis, sign] (sign turns forward and out into the part's own angle).
type Joint = [keyof Pick<SkinObject, "rightArm" | "leftArm" | "rightLeg" | "leftLeg" | "head">, "x" | "z", number];
const JOINTS: Joint[] = [
	["rightArm", "x", -1], ["leftArm", "x", -1], ["rightArm", "z", -1], ["leftArm", "z", 1],
	["rightLeg", "x", -1], ["leftLeg", "x", -1], ["rightLeg", "z", -1], ["leftLeg", "z", 1],
	["head", "x", 1],
];

/**
 * Arms, legs and head on springs, drawn on top of the state's pose: each joint swings toward where the state aims it,
 * lags behind, overshoots by the feel picked for this motion, and settles. Nothing aimed, it settles back to the pose.
 * Put on just before the pose is read for drawing (so a change of state blends from it) and taken off again before the
 * state works on its own pose, so it never builds up.
 */
export class Limbs {
	private readonly x = JOINTS.map(() => 0); // offsets (rad)
	private readonly v = JOINTS.map(() => 0); // their speeds (rad/s)
	private readonly goal = JOINTS.map(() => 0);
	private readonly drawn = JOINTS.map(() => 0); // what put() added, for takeOff()
	private on = false;
	private w = 11;
	private z = 0.4;
	/** Picked with the feel: how far each arm reaches (right, left), leans forward and stands out falling, how far the head looks down, how far
	 * the legs spread, which leg goes forward (±1), the windmill's pace (rad/s) and start. */
	private reach = [1, 1];
	private lean = [0.3, 0.3];
	private open = [0.4, 0.4];
	private look = 0.25;
	private spread = 1;
	private split = 1;
	private wind = 10;
	private phase = 0;
	private turn = 0; // the flail's angle so far (rad): its pace changes with the spin

	/** A new feel for the next motion, so no two are quite alike. */
	vary() {
		this.w = between(...FEEL_W);
		this.z = between(...FEEL_Z);
		this.reach = [between(0.75, 1.25), between(0.75, 1.25)];
		this.lean = [between(-0.1, 0.7), between(-0.1, 0.7)];
		this.open = [between(0.2, 0.6), between(0.2, 0.6)];
		this.look = between(0.15, 0.4);
		this.spread = between(0.6, 1.3);
		this.split = Math.random() < 0.5 ? -1 : 1;
		this.wind = between(8, 12);
		this.phase = this.turn = between(0, 2 * Math.PI);
	}

	private aim(a: Aim) {
		const g = this.goal;
		[g[0], g[1]] = a.armFwd;
		[g[2], g[3]] = a.armOut;
		[g[4], g[5]] = a.legFwd ?? [0, 0];
		[g[6], g[7]] = a.legOut ?? [0, 0];
		g[8] = a.head ?? 0;
	}

	/** Nothing aimed: back to the pose. */
	rest() {
		this.goal.fill(0);
	}

	/** Some limb is off the pose. */
	get swung() {
		return this.x.some((x) => x !== 0);
	}

	/** Still, at once (a blend of the whole pose covers the change). */
	reset() {
		this.x.fill(0);
		this.v.fill(0);
		this.goal.fill(0);
	}

	/**
	 * Falling for `time` (s) at `fast` (0 to 1) of full speed: the arms float up and out, the legs part, the head looks
	 * down at where it lands; the longer it falls, the more the arms windmill.
	 */
	falling(time: number, fast: number) {
		const [r, l] = this.reach.map((k) => k * fast), mill = fast * 0.9 * Math.min(1, Math.max(0, time - 0.2) / 0.4), a = this.wind * time + this.phase;
		const leg = 0.35 * fast * this.split + 0.25 * mill * Math.sin(0.8 * a);
		this.aim({
			armFwd: [this.lean[0] * r + mill * Math.sin(a), this.lean[1] * l + mill * Math.sin(a + Math.PI)],
			armOut: [this.open[0] + 1.5 * r + 0.3 * mill * Math.cos(a), this.open[1] + 1.5 * l + 0.3 * mill * Math.cos(a + Math.PI)],
			legFwd: [leg, -leg],
			legOut: [0.12 + 0.2 * fast * this.spread, 0.12 + 0.2 * fast * this.spread],
			head: this.look + 0.25 * fast,
		});
	}

	/** Touching down at `fast` (0 to 1): back to the pose, the arms flung down past it and the head nodding with the jolt. */
	landed(fast: number) {
		this.rest();
		this.v[2] -= 6 * fast;
		this.v[3] -= 6 * fast;
		this.v[8] += 4 * fast;
	}

	/** Crouched to jump: the arms swing back, the head down. */
	windingUp() {
		this.aim({ armFwd: [-0.6 * this.reach[0], -0.6 * this.reach[1]], armOut: [0.1, 0.1], head: 0.15 });
	}

	/**
	 * Jumping, at `rise` of the speed it took off with (1; 0 at the top, below 0 coming down): the arms swing up in front, then
	 * float out to the sides. The legs part as much as `stride` (0 to 1): back to 0 in time to land on both feet.
	 */
	leaping(rise: number, stride = 0) {
		const down = smooth(clamp((1 - rise) / 2, 0, 1)), [r, l] = this.reach, leg = 0.45 * this.split * this.spread * stride;
		this.aim({
			armFwd: [1.4 * r * (1 - down) + this.lean[0] * down, 1.4 * l * (1 - down) + this.lean[1] * down],
			armOut: [this.open[0] + 0.7 * r * down, this.open[1] + 0.7 * l * down],
			legFwd: [leg, -0.8 * leg],
			head: -0.2 * (1 - down) + 0.5 * this.look * down,
		});
	}

	/** Set a block of a ladder down: a jolt through the other arm and the head, never the same. */
	jolt() {
		this.v[1] += between(-2, 2);
		this.v[3] += between(0, 1.5);
		this.v[8] += between(0.5, 2);
	}

	/** Climbing hand over hand (`by`: 1 the right hand highest, -1 the left): each hand reaches as far as it likes, the elbow of the one pulling goes out. */
	climbing(by: number) {
		const [r, l] = this.reach, high = 0.5 * by;
		this.aim({
			armFwd: [0.5 * (r - 1), 0.5 * (l - 1)],
			armOut: [0.2 * r * (0.5 - high), 0.2 * l * (0.5 + high)],
			legOut: [0.12 * this.spread * (0.5 + high), 0.12 * this.spread * (0.5 - high)],
			head: 0.15 * this.split * by * this.look,
		});
	}

	/**
	 * Carried by a window, moving to its left, forward and down at these shares (-1 to 1) of the fastest it can: what hangs trails
	 * behind, so a start, a turn and a stop each swing it over; the arms stand out for balance, higher going down.
	 */
	riding(left: number, forward: number, down: number) {
		const [r, l] = this.reach, out = 0.7 * Math.min(1, Math.hypot(left, forward, down)) + 0.6 * Math.max(0, down);
		this.aim({
			armFwd: [-0.9 * forward * r, -0.9 * forward * l],
			armOut: [Math.max(0, (out + 0.8 * left) * r), Math.max(0, (out - 0.8 * left) * l)],
			head: -0.35 * forward - 0.25 * down,
		});
	}

	/**
	 * Tumbling through the air, spinning (x, y, z) rad/s about the body's own axes (x across it, y along it, z out of its
	 * front), for dt: the faster it spins, the farther the limbs are flung out from the axis and the harder and faster they
	 * flail; flipping head over heels flings the arms up over the head. As bounces take the spin off, they calm down.
	 */
	tumbling(dt: number, x: number, y: number, z: number) {
		const spin = Math.hypot(x, y, z), fast = Math.min(1, spin / 14), flip = spin ? Math.abs(x) / spin : 0;
		this.turn += this.wind * (0.7 + 0.5 * fast) * dt;
		const a = this.turn, mill = 0.5 + 0.7 * fast, [r, l] = this.reach, kick = (0.25 + 0.45 * fast) * this.split * Math.sin(0.8 * a + 1);
		this.aim({
			armFwd: [0.5 * this.lean[0] + mill * r * Math.sin(a) + 1.2 * fast * flip, 0.5 * this.lean[1] + mill * l * Math.sin(a + Math.PI) + 1.2 * fast * flip],
			armOut: [this.open[0] + r * (0.3 + 0.7 * fast * (1 - flip)) + 0.3 * mill * Math.cos(a), this.open[1] + l * (0.3 + 0.7 * fast * (1 - flip)) + 0.3 * mill * Math.cos(a + Math.PI)],
			legFwd: [kick, -kick],
			legOut: [0.1 + 0.3 * fast * (1 - flip) * this.spread, 0.1 + 0.3 * fast * (1 - flip) * this.spread],
			head: -0.25 * fast + 0.15 * Math.sin(0.5 * a),
		});
	}

	/**
	 * The body's spin across it (x) and out of its front (z) dropped by this much (rad/s) at once (a bounce, a wall): the limbs go
	 * on turning the old way for a moment and whip past their pose.
	 */
	whip(x: number, z: number) {
		const v = this.v, fx = clamp(0.7 * x, -8, 8), fz = clamp(0.7 * z, -8, 8);
		v[0] -= fx;
		v[1] -= fx;
		v[2] -= fz;
		v[3] += fz;
		v[4] -= fx;
		v[5] -= fx;
		v[6] -= fz;
		v[7] += fz;
		v[8] += fx;
	}

	/** Down for good (a throw that lies flat): the limbs flop onto the ground and soon lie still. */
	settle() {
		this.rest();
		this.z = Math.max(this.z, 0.5);
	}

	/** Thrown off balance for `time` (s): arms windmilling forward, harder at first, out to the sides. */
	balancing(time: number, length: number) {
		const k = (1 - Math.min(1, time / length)) ** 2, [r, l] = this.reach.map((x) => x * k), a = this.wind * time + this.phase;
		this.aim({
			armFwd: [1.3 * r * Math.sin(a), 1.3 * l * Math.sin(a + 0.6)],
			armOut: [0.9 * r + 0.3 * r * Math.cos(a), 0.9 * l + 0.3 * l * Math.cos(a + 0.6)],
			head: 0.2 * k * Math.sin(0.5 * a),
		});
	}

	/** Stumbling: arms out for balance, one ahead of the other, eyes on the feet. */
	stumbling() {
		const [r, l] = this.reach;
		this.aim({ armFwd: this.split > 0 ? [0.6 * r, 0.1] : [0.1, 0.6 * l], armOut: [0.9 * r, 0.9 * l], head: 0.3 });
	}

	/** Landing low: hands reach down toward the ground, head down; then up again. */
	crouching(reaching: boolean) {
		const [r, l] = this.reach;
		this.aim(reaching ? { armFwd: [r, 0.9 * l], armOut: [0.25, 0.25], head: 0.35 } : { armFwd: [0, 0], armOut: [0, 0], head: -0.15 });
	}

	/** Sat down hard: the hands behind on the ground, the head hanging. */
	sitting() {
		this.aim({ armFwd: [-0.6, -0.6], armOut: [0.35 * this.reach[0], 0.35 * this.reach[1]], head: 0.35 });
	}

	/**
	 * Back up, looking up at where it fell from for `length` (s); `rub`: one hand rubbing the head, raised once up (far from
	 * how it sat, the hand would blend the other way round) and down again before the end.
	 */
	lookingUp(time: number, length: number, rub: boolean) {
		const k = rub ? smooth(clamp((time - 0.3) / 0.4, 0, 1)) * (1 - smooth(clamp((time - length + 0.35) / 0.35, 0, 1))) : 0;
		this.aim({ armFwd: [2.7 * k, 0], armOut: [(0.45 + 0.12 * Math.sin(14 * time)) * k, 0], head: -0.55 });
	}

	/** Hurt: a flinch first, the head back and the arms up a little, before the hurt itself pulls the other way. */
	flinch() {
		this.v[0] -= 3;
		this.v[1] -= 3;
		this.v[8] -= 4;
	}

	/** Staggering back hurt, `k` (0 to 1) of the way: the arms come forward and out, the head drops. */
	staggering(k: number) {
		const [r, l] = this.reach;
		this.aim({ armFwd: [0.55 * r * k, 0.55 * l * k], armOut: [0.3 * r * k, 0.3 * l * k], head: 0.35 * k });
	}

	/** Dizzy, swaying round (`sway`, the angle round, rad) as much as `k` (0 to 1): the arms hang loose and swing with it, the head hangs. */
	reeling(sway: number, k: number) {
		const side = 0.3 * k * Math.sin(sway - 0.5);
		this.aim({ armFwd: [0.15 * k, 0.15 * k], armOut: [0.15 * k + side, 0.15 * k - side], head: k * (0.2 + 0.1 * Math.sin(sway + 1)) });
	}

	/** Winded, bent over `k` (0 to 1): the hands toward the knees, the head down, panting for `time` (s). */
	winded(time: number, k: number) {
		const pant = 0.06 * Math.sin(9 * time), [r, l] = this.reach;
		this.aim({ armFwd: [(0.7 * r + pant) * k, (0.7 * l + pant) * k], armOut: [0.1 * k, 0.1 * k], head: (0.15 + pant) * k });
	}

	/** Swing for dt and add the offsets to the joints. */
	put(s: SkinObject, dt: number) {
		const n = Math.max(1, Math.ceil(dt / STEP)), h = dt / n, w2 = this.w * this.w, damp = 2 * this.z * this.w;
		JOINTS.forEach(([part, axis, sign], i) => {
			for (let k = 0; k < n; k++) {
				this.v[i] += (w2 * (this.goal[i] - this.x[i]) - damp * this.v[i]) * h;
				if ((i === 2 || i === 3) && this.x[i] < 0 && this.v[i] < 0) this.v[i] *= -0.3; // the arm bumps into the body's side
				this.x[i] += this.v[i] * h;
			}
			this.drawn[i] = sign * this.x[i];
			s[part].rotation[axis] += this.drawn[i];
		});
		this.on = true;
	}

	/** Take off what put() added. */
	takeOff(s: SkinObject) {
		if (!this.on) return;
		JOINTS.forEach(([part, axis], i) => (s[part].rotation[axis] -= this.drawn[i]));
		this.on = false;
	}
}
