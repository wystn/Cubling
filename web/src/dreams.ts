import { between, clamp, keyed, Spring } from "./math";

/** What it does now and then in its sleep: roll its head to the viewer or away, nod, reach for something, or kick. */
type Dream = "look" | "away" | "nod" | "reach" | "kick";
const DREAMS: Dream[] = ["look", "away", "nod", "reach", "kick"];
const FIRST: [number, number] = [6, 14]; // asleep this long (s) before the first one
const EVERY: [number, number] = [14, 35]; // and this long between them
const LENGTH: Record<Dream, [number, number]> = { look: [3, 6], away: [3, 6], nod: [2.6, 3.4], reach: [2.9, 2.9], kick: [0.9, 0.9] };
const ROLL_AFTER = 1.2; // just asleep, the face stays with the viewer this long (s), then turns up
const ROLL_RATE = 3; // how fast the head rolls (see Spring)
const WAKE_RATE = 10; // and on waking
const CALM_SECONDS = 0.2; // woken in the middle of it, an arm or a leg comes back down this fast
// Rows of [seconds, rad]: the arm goes up, the hand grabs twice, then it drops and bounces once.
const REACH_KEYS = [[0, 0], [0.75, 1.5], [0.95, 1.72], [1.15, 1.48], [1.35, 1.72], [1.55, 1.5], [2.15, 1.56], [2.45, 0.04], [2.58, 0.16], [2.75, 0]];
const KICK_KEYS = [[0, 0], [0.14, 0.42], [0.32, 0.08], [0.48, 0.34], [0.75, 0]];
const NOD = { by: 0.07, seconds: 0.42 }; // how far the head bobs (rad), and how often
const PUSH = 3; // the arm on its way out lifts the blanket this much (units)

/** Stirring in its sleep: never the same thing twice in a row, and not with reduce motion. */
export class Dreams {
	/** The arm's and the leg's angle up off the bed (rad), and the head's nod. */
	reach = 0;
	kick = 0;
	nod = 0;
	private readonly rolled = new Spring(); // 1: the face to the viewer, 0: up, -1: away
	private dream: Dream | null = null;
	private last: Dream | null = null;
	private asleep = 0; // for how long (s)
	private next = 0; // when on that clock
	private t = 0; // into the dream (s)
	private length = 0;
	private size = 1; // falls to 0 on waking
	private readonly out = [0];

	/** Lying down, the face is with the viewer. */
	begin() {
		this.dream = null;
		this.asleep = this.reach = this.kick = this.nod = 0;
		this.next = between(...FIRST);
		this.rolled.x = 1;
		this.rolled.v = 0;
	}

	get face() {
		return this.rolled.x;
	}

	/** How much the arm lifts the blanket (units), until the hand is out. */
	get push() {
		return PUSH * Math.sin(Math.PI * clamp(this.reach / 1.3, 0, 1));
	}

	get moving() {
		return this.dream !== null || Math.abs(this.rolled.v) > 0.05;
	}

	get forChecks() {
		return { kind: this.dream, t: this.t, face: this.face, reach: this.reach, kick: this.kick };
	}

	/** Dream this now. */
	start(dream: Dream) {
		this.dream = this.last = dream;
		this.t = 0;
		this.size = 1;
		this.length = between(...LENGTH[dream]);
	}

	update(dt: number, asleep: boolean, calm: boolean) {
		if (asleep) this.asleep += dt;
		else this.size = Math.max(0, this.size - dt / CALM_SECONDS);
		if (this.dream) {
			this.t += dt;
			if (this.t >= this.length || this.size <= 0 || calm) {
				this.dream = null;
				this.next = this.asleep + between(...EVERY);
			}
		} else if (asleep && !calm && this.asleep >= this.next) {
			const others = DREAMS.filter((d) => d !== this.last);
			this.start(others[Math.floor(Math.random() * others.length)]);
		}
		const { dream, t, out } = this;
		this.reach = dream === "reach" ? keyed(REACH_KEYS, t, this.size, out)[0] : 0;
		this.kick = dream === "kick" ? keyed(KICK_KEYS, t, this.size, out)[0] : 0;
		this.nod = dream === "nod" ? NOD.by * this.size * Math.sin(Math.PI * clamp(t / this.length, 0, 1)) * (1 - Math.cos((2 * Math.PI * t) / NOD.seconds)) : 0;
		const to = !asleep || this.asleep < ROLL_AFTER || dream === "look" || dream === "nod" ? 1 : dream === "away" ? -1 : 0;
		this.rolled.follow(to, asleep ? ROLL_RATE : WAKE_RATE, dt);
	}
}
