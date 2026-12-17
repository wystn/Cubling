import { Box3, Camera, CanvasTexture, CircleGeometry, Euler, Group, Material, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, Object3D, Quaternion, Sprite, SpriteMaterial, Vector2, Vector3 } from "three";
import { type BodyPart, NameTagObject, PlayerAnimation, PlayerObject, type SkinObject } from "skinview3d";
import { inferModelType, loadSkinToCanvas } from "skinview-utils";
import { Bed, BED_BACK, BED_LEFT, BED_RIGHT, BED_TOP } from "./bed";
import { Dreams } from "./dreams";
import { FishingGear, ISLAND, POND_PARTS } from "./fishing";
import type { Place } from "./host";
import { Ladder } from "./ladder";
import { artFromImage, Crumbs, FOODS, GAME_FOOD_TEXEL, GAME_FOODS, itemMesh } from "./items";
import { type AppWindow, BODY, EDGE, findLedges, type Ledge, ledgeAt, ledgeBelow } from "./ledges";
import { Limbs } from "./limbs";
import { between, clamp, keyed, smooth, Spring } from "./math";
import { legsDrop, Steps, strideFor, Walk } from "./steps";
import { drawDefaultSkin, finish, gameImage } from "./textures";
import { type Climb, findTrips, type Leap, sameTrip, tripStart } from "./trips";

export type Wander = "often" | "normal" | "rare" | "off";
export type SkinModel = "auto" | "default" | "slim";
export interface Settings {
	walkSpeed: number; // blocks per second
	wander: Wander;
	reduceMotion: boolean;
	climbWindows: boolean; // up onto app windows by itself (ladders, jumps); put there by hand, it stands there anyway
}
/** Where the feet may go, in CSS px of the page. */
export interface Area {
	left: number;
	top: number;
	right: number;
	bottom: number;
}

type State = "idle" | "turn" | "walk" | "react" | "sleep" | "held" | "drop" | "land" | "hurt" | "eat" | "fish" | "trip" | "bed" | "away"; // land: back on its feet after a fall, catching itself; bed: laying one to sleep in, or taking it away; away: between two screens
/** How it catches itself after a fall that was not a throw: one of the first three from a middling height (see LAND_MID), never the same twice in a row; sat down hard where the fall cost hearts, then up, looking up. */
type Landing = "stumble" | "crouch" | "balance" | "sit" | "lookup";
/** Hurt after a hard landing, never the same twice in a row: staggering back, dizzy on its feet, or bent over winded. */
type Hurt = "stagger" | "dizzy" | "winded";
/** Eating: take food out of the pocket, raise it, eat until healed, put it back. Seconds for the moves. */
type EatPhase = "out" | "raise" | "eat" | "away";
const EAT_MOVE = { out: 0.45, raise: 0.55, away: 0.55 };
const EAT_MIN = 1.6; // eat at least this long
const HEAL_EVERY = 0.4; // one half heart per this many seconds of eating
// Right arm angles (radians): at the pocket on the hip, and at the mouth.
const POCKET_X = 0.4;
const MOUTH_X = -2.0;
const MOUTH_Z = 0.4;
const EAT_HEAD = 0.2; // head tilt toward the food while eating
/** Each bite takes its own time (s) and size (0 to 1); now and then the food just stays at the mouth a moment. */
const BITE_SECONDS: [number, number] = [0.17, 0.3];
const BITE_SIZE: [number, number] = [0.6, 1.1];
const BITE_PAUSE = { chance: 0.15, seconds: [0.25, 0.5] as [number, number] };
const FOOD_AWAY_SECONDS = 0.2; // eating cut short, the food shrinks away in the hand this fast
/** A trip to or from a window: turn, then crouch and jump; or lay a ladder and climb it, hopping between its top and the edge. */
type TripPhase = "turn" | "crouch" | "lay" | "climb" | "hop" | "away";
/** Of those, the ones with the feet on the ground. */
const TRIP_STANDING: TripPhase[] = ["turn", "crouch", "lay", "away"];
const TRIP_CHANCE = { desktop: 0.25, ledge: 0.4 }; // a wander becomes a trip this often, where there is one to make
const CLIMB_SPEED = 37.6; // units/s: Minecraft's 2.35 blocks a second
const CLIMB_STRIDE = 24; // up the ladder this far (units), each arm and leg goes round once
const CLIMB_ARM = { at: -2.3, by: 0.45 }; // the arms reach up the ladder (rad), one after the other
const CLIMB_LEG = { at: -0.35, by: 0.4 };
const LADDER_SWINGS = 12; // a tall ladder is laid several blocks a swing, in this many
const HOP = { least: 12, over: 5, crouch: 0.16 }; // a jump goes this high and at least this far over the far edge (units), after a crouch (s)
/** How it comes in from another screen. */
type Entrance = "flung" | "walk" | "peek" | "hops" | "fall" | "ladder";
const OUT = 60; // this far past an edge (CSS px) it is out of sight, however it tumbles
/** Flung off a screen at this speed (CSS px/s), or faster to be gone within a second; onto the next, it flies up this fast (units/s) from this high (units). */
const FLING = { off: [1300, 2200] as [number, number], up: [60, 130] as [number, number], from: [20, 100] as [number, number] };
const HURRY = 2; // now and then it runs in, this much faster than it walks
const OUT_ROOM = 30; // down behind app windows, it comes out this far clear of them (px)
const PAST_MAX = 0.5; // thrown past the page's edge toward another screen, it bounces back after this long (s) unless the page moves there
/** What a click makes the character do (see the keys below). */
type Reaction = "wave" | "jump" | "crouch" | "nod" | "swing";
const REACTIONS: Reaction[] = ["wave", "jump", "crouch", "nod", "swing"];
/** With reduce motion: no jumping. */
const CALM_REACTIONS: Reaction[] = ["wave", "crouch", "nod", "swing"];
/** What the action wheel and the tray menu offer. */
export type Action = Reaction | "sleep" | "eat" | "fish";

/** CSS px per world unit. A block is 16 units, so 48 px; the character is about 100 px tall. */
export const PX = 3;
const BLOCK = 16;
/** The ground (and everything on it) leans toward the viewer, as if seen from 20 degrees above: block tops show. */
const TILT = (20 * Math.PI) / 180;
/** Screen px per px of ground toward or away from the viewer: such walks move this much less on screen. */
const DEPTH = Math.sin(TILT);
const SLEEP_AFTER_MS = 10 * 60 * 1000;
const NAP_SECONDS = 60; // a nap asked for
/** Falling asleep, turned side-on: rows [seconds, sit, head turned to the viewer, lie back, stretch], each 0 to 1 (see Sleeping). */
const SLEEP_KEYS = [[0, 0, 0, 0, 0], [0.25, 0.08, 0, 0, 0], [0.55, 0.85, 0, 0, 0], [0.7, 1, 0.3, 0.08, 0], [0.95, 1, 1, 0.35, 0], [1.4, 1, 1, 1, 0]];
/** Waking: sit up as the head turns back, stretch the arms overhead leaning back a little, stand up. */
const WAKE_KEYS = [[0, 1, 1, 1, 0], [0.15, 1, 0.85, 0.8, 0], [0.4, 1, 0.15, 0.25, 0], [0.55, 1, 0, 0, 0], [0.95, 1, 0, 0.1, 0.95], [1.1, 1, 0, 0.1, 1], [1.5, 0.8, 0, 0, 0], [1.9, 0, 0, 0, 0]];
/** The same two in a bed, from standing in front of it facing the viewer, and how far onto it the hips are and how far the blanket is
 * drawn over: hop back to sit on its edge, the legs leading so that they clear it; swing them up along it, the head staying with the
 * viewer; lie back; pull the blanket over from the far side. */
const BED_SLEEP_KEYS = [
	[0, 0, 0, 0, 0, 0, 0],
	[0.18, 0.06, 0, 0, 0, 0, 0],
	[0.38, 0.6, 0, 0, 0, 0.25, 0],
	[0.6, 0.97, 0, 0, 0, 0.85, 0],
	[0.75, 1, 0, 0, 0, 1, 0],
	[0.85, 1, 0.03, 0, 0, 1, 0],
	[1.35, 1, 0.97, 0.06, 0, 1, 0],
	[1.5, 1, 1, 0.2, 0, 1, 0],
	[2, 1, 1, 1, 0, 1, 0],
	[2.1, 1, 1, 1, 0, 1, 0],
	[3, 1, 1, 1, 0, 1, 1],
];
const BED_WAKE_KEYS = [
	[0, 1, 1, 1, 0, 1, 1],
	[0.1, 1, 1, 1, 0, 1, 1],
	[0.6, 1, 1, 1, 0, 1, 0.04],
	[0.7, 1, 1, 0.95, 0, 1, 0],
	[1.05, 1, 0.97, 0.1, 0, 1, 0],
	[1.55, 1, 0, 0, 0, 1, 0],
	[1.95, 1, 0, 0.06, 0.95, 1, 0],
	[2.1, 1, 0, 0.06, 1, 1, 0],
	[2.45, 1, 0, 0, 0.1, 1, 0],
	[2.65, 0.85, 0, 0, 0, 0.65, 0],
	[2.85, 0.5, 0, 0, 0, 0.15, 0],
	[3.05, 0.06, 0, 0, 0, 0, 0],
	[3.2, 0, 0, 0, 0, 0, 0],
];
const BED_HOP = 3.5; // hopping onto the bed or off it, the hips rise this much (units)
const BLANKET_ARMS = 0.9; // pulling the blanket over or throwing it back, the arms come up this far (rad)
/** Laying the bed behind it, or taking it away: one swing of the arm. In between, throw the blanket back, and turn to the viewer. */
type BedPhase = "lay" | "open" | "front" | "pack";
/** Throwing the blanket back: the hand goes down to its edge, up with it, and down again (s; rad). */
const OPEN_KEYS = [[0, 0, 0], [0.3, -0.7, 0], [0.65, -1.9, 0.75], [0.8, -2, 1], [1.2, 0, 1]];
const BED_TURN = (3 * Math.PI) / 4; // meanwhile it is turned this far from the viewer (rad): toward the bed, and in sight
const ICONS_WAIT = 3; // no word of the desktop icons for this long (s): it sleeps on the ground
const UNDO_SPEED = 1.5; // woken while still sitting down, falling asleep plays back this much faster
const SLEEP_HOLD = 0.1; // back on the feet, it stands still this long (s) before the next state takes over
const SEAT = 2.3; // the hip joints' height sitting or lying (units): half a leg's thickness, and a little
const HIPS_TO_FEET = 12; // a leg's length (units)
const ARM = 10; // from the shoulder to the hand (units)
/** Lying with the arms up by `pull` (rad), the blanket is this much higher at `d` from the shoulders, to go over the hands (units). */
function overHands(d: number, pull: number) {
	const hand = ARM * Math.cos(pull), thick = 2 * Math.sin(pull); // the arm's own
	return d < hand ? d * Math.tan(pull) + thick : (ARM * Math.sin(pull) + thick) * (1 - smooth(Math.min(1, (d - hand) / 12)));
}
const SLEEP_BREATH = { seconds: 4.5, rise: 0.3 }; // asleep, the chest rises this much (units)
const Z_EVERY = 1; // a Z floats up from the head every second, for 3 s
const Z_SECONDS = 3;
const LIE_ROOM = { desktop: 30, ledge: 100 }; // lying down, the head goes a body's length behind: this near an edge of the area (px), lie the other way
const WANDER_RANGE: Record<Exclude<Wander, "off">, [number, number]> = { often: [10, 30], normal: [20, 60], rare: [60, 180] };
const WALK_RAMP = 0.25; // seconds to reach walking speed
const ARRIVE_SECONDS = 0.6; // coming to rest from walking speed takes this long, slowing smoothly onto the target
/** States that stand on their own feet: the feet stay planted and step (see steps.ts). */
const STANDING: State[] = ["idle", "turn", "walk", "react", "eat", "land", "bed"];
/** Of those, the ones with the hands free: an animation (Stand, WalkSwing, Reacting) moves the arms, and the keys can steer. */
const HANDS_FREE: State[] = ["idle", "turn", "walk", "react"];
/** And of those, the ones with the arms at rest or in their stride: a key jump or a ride may swing them. */
const ARMS_FREE: State[] = ["idle", "turn", "walk"];
const ARM_SWING = 0.7; // walking arms swing this much of the legs' angle (Minecraft's own ratio)
const HIP_DROP = 0.75; // the hips come down this much of what spread legs lift the feet; the feet rise by the rest
/** Turning: average speed (rad/s) within these times (s). A walk turns in place first when it must turn more than TURN_FIRST (rad). */
const TURN_SPEED = 3.5;
const TURN_MIN = 0.2;
const TURN_MAX = 0.7;
const TURN_FIRST = 0.6;
/** A wander walk mostly heads this far (rad) either side of the facing; it turns back only when the way ahead is blocked. */
const WANDER_AHEAD = 1.75;
/** Standing this long (s) before the head starts to look around; just after a walk it looks to one side once. */
const LOOK_AFTER = 3;
/** A breath every BREATH_SECONDS (s, give or take 15% breath to breath) nods the head up this much (rad) and lifts the shoulders. */
const BREATH_SECONDS = 3.6;
const BREATH_HEAD = 0.025;
const BREATH_ARMS = 0.015;
/** Standing arms rest this far out (rad) and sway about it by ARM_SWAY, each at its own pace: [out, forward] seconds a sway, right arm then left. */
const ARM_OUT = Math.PI * 0.02;
const ARM_SWAY = { out: 0.03, forward: 0.04 };
const ARM_SWAY_SECONDS = [[3.4, 4.7], [3.1, 5.3]];
/** Every WEIGHT_EVERY (s) or so a standing character moves its hips this far (units) over one foot, or back between them. */
const WEIGHT_SHIFT: [number, number] = [0.7, 1.1];
const WEIGHT_EVERY: [number, number] = [4, 10];
const WEIGHT_RATE = 3; // how fast (1/s) the hips follow
/**
 * Reactions as keys, rows of [seconds, values...]: each value passes smoothly through every row, never overshooting it,
 * and stops for an instant only where it turns back; a reaction starts and ends standing still. Each time it plays, the
 * values reach further from the first row (standing) or less far, and the pace changes, by up to REACT_VARY.
 */
const REACT_VARY = 0.15;
// Wave: the right arm (forward, out) goes up beside the head, waves toward the head and out two or three times, comes down.
const WAVE_UP = [0.15, -2.4];
const WAVE_TO = [[0.15, -2.7], [0.15, -2.1]];
const WAVE_RAISE = 0.36;
const WAVE_HALF = 0.16;
const WAVE_LOWER = 0.4;
// Swing: right arm (forward, out), left arm (forward), shoulders' twist: wind up, hold, strike down across, settle, come back.
const SWING_KEYS = [
	[0, 0, -ARM_OUT, 0, 0],
	[0.34, -2.6, -0.45, -0.2, -0.12],
	[0.42, -2.7, -0.5, -0.2, -0.14],
	[0.58, -0.45, 0.5, 0.25, 0.14],
	[0.68, -0.3, 0.55, 0.22, 0.15],
	[1.08, 0, -ARM_OUT, 0, 0],
];
// Crouch: twice toward the sneak pose (1: all the way) and back up.
const CROUCH_KEYS = [[0, 0], [0.2, 0.87], [0.3, 0.87], [0.52, 0], [0.6, 0], [0.8, 0.87], [0.9, 0.87], [1.16, 0]];
// Nod: the head goes down (rad) twice.
const NOD_KEYS = [[0, 0], [0.18, 0.4], [0.4, 0], [0.58, 0.4], [0.84, 0]];
// Jump: the crouch before it springs up and the one it lands into; the arms swing on the springs (see Limbs).
const JUMP_KEYS = [[0, 0], [0.14, 0.45], [0.24, 0], [0.64, 0], [0.76, 0.4], [1, 0]];
/** A jump leaves the ground at JUMP_UP (s) and flies for JUMP_AIR (s), JUMP_HEIGHT (units) at the top. */
const JUMP_UP = 0.14;
const JUMP_AIR = 0.5;
const JUMP_HEIGHT = 9;
/** How high a held character is lifted off its shadow, in world units (24 px). */
const LIFT = 8;
/** A held character hangs from a point between the chest and the top of the head (units above the feet). */
const HANG_MIN = 18;
const HANG_MAX = 30;
/** Health in half hearts. It never drops below one half heart. */
const MAX_HP = 20;
const HEARTS_SECONDS = 4;
const GRAVITY = 300; // world units per s², about 900 px/s²
/** Release speeds (CSS px/s): slower releases just drop; faster ones are capped. */
const THROW_MIN = 700;
const THROW_MAX = 3000;
/** Hits slower than these (CSS px/s) do no harm. */
const SAFE_LANDING = 900;
const SAFE_WALL = 700;
/**
 * Dangling: the body swings like a pendulum of this length (px) that swings 7 rad/s on its own, so `SWING_G` is the
 * gravity it feels (px/s²). It can swing over the top; damping and some air drag calm it within about 3 s.
 */
const SWING_W2 = 49;
const SWING_LEN = 60;
const SWING_G = SWING_W2 * SWING_LEN;
const SWING_DAMP = 2.8;
const SWING_DRAG = 0.06;
/** Arms, legs and head chase where they would hang through a spring (rad/s, damping ratio): about 80 ms late. */
const LIMB_W = 11;
const LIMB_Z = 0.4;
const LIMB_KICK = 0.5; // how much a jerk of the hand flings them
const LIMB_BEND = 1.4; // the most a joint bends away from where it hangs (rad)
const HEAD_W = 16;
const HEAD_Z = 0.5;
/** Thrown: the body spins around its middle, this high above the feet, and is this tall (units). */
const BODY_MID = 16;
const BODY_H = 32;
/** A window that carries it faster than this (CSS px/s, over about RIDE_TIME s) slips out from under it. */
const RIDE_MAX = 900;
const RIDE_TIME = 0.1;
const SOFT_BOUNCE = 60; // not thrown, it bounces up at most this fast (units/s)
const FALL_FAST = 250; // falling (not thrown) this fast (units/s) or faster, the arms fly up all the way
const LAND_MID = 160; // landing this fast (units/s; from about 120 px) it catches itself (Landing) instead of bouncing
const SIT_TIME = [0.5, 0.9] as const; // sat down hard for this long (s)
const SIT_RISE = 0.4; // then up in this long (s)
const STUMBLE = [5, 10] as const; // a stumble carries it this far on the ground (units; 15 to 30 px across the screen)
const STUMBLE_STEP = 7; // in steps no longer than this (units): one, or two from farther; then the other foot closes up
const HURT_TIME = { stagger: [0.55, 0.75], dizzy: [1.1, 1.5], winded: [0.9, 1.2] } as const; // how long each hurt lasts (s)
const HOP_OVER = 4; // let go below a window's edge, it hops up this far over it (units)
const TOSS_HEIGHT = 100; // the highest a throw lifts it (units, 300 px)
// On the ground after a throw: fall flat, lie still, push the chest up on the arms, stand up around the feet (seconds).
const FLOP = 0.3;
const LIE = 0.5;
const PUSH = 0.35;
const RISE = 0.5;
const PUSH_ANGLE = 0.55; // how far the chest comes up on straight arms (rad)
const Z_AXIS = new Vector3(0, 0, 1);
const UPRIGHT = new Quaternion();
/** Fishing: lay a pond, sit on a chair, catch a few fish, put it all away. Seconds for the moves. */
type FishPhase = "build" | "sit" | "cast" | "wait" | "bite" | "reel" | "stash" | "pack";
/** The pond goes down, and comes apart, one block (and last or first the water) per swing of the arm, as fast as the game
 * places blocks with the button held (4 ticks). The arm comes up to ready first and goes down after; angles in rad. */
const LAY_SWING = 0.2;
const LAY_READY = 0.25;
const LAY_ARM = { ready: -0.45, reach: -1.15 };
const LAY_SECONDS = 2 * LAY_READY + POND_PARTS * LAY_SWING;
const PACK_UP = 0.8; // putting the rod away and getting up from the chair, before the pond comes apart (s)
/** Casting: wind up, whip forward letting go of the bobber on the way, settle back to holding; then the bobber's flight (s). */
const CAST = { back: 0.3, whip: 0.15, settle: 0.3, release: 0.38, fly: 0.5 };
/** How far the arm and the rod tilt from holding at the top of the wind-up (hand by the head, rod tip up behind it) and
 * past holding at the end of the whip (rad; negative: up and back). */
const CAST_ARM = { up: -1.6, past: 0.25 };
const CAST_ROD = { up: -1.6, past: 0.35 };
const CAST_ARC = 16; // the bobber's lob above a straight drop to the water (units): seen from the front, it goes up a little first
const FISH_MOVE: Record<Exclude<FishPhase, "wait">, number> = { build: LAY_SECONDS, sit: 0.6, cast: CAST.release + CAST.fly, bite: 0.5, reel: 0.7, stash: 0.5, pack: PACK_UP + LAY_SECONDS };
const FISH_WAIT: [number, number] = [8, 25];
const NIBBLES = 3; // up to this many nibbles (the bobber dips) before the bite
const NIBBLE_SECONDS = 0.3;
const FISH_LOOK_RATE = 9; // the head turns to each block, to the viewer and back to the bobber this fast (see Spring)
const WAVE_SECONDS = WAVE_RAISE + 4 * WAVE_HALF + WAVE_LOWER; // waving back while fishing: up, two waves, down
// Seated, on top of holdRod's head 0.3 down: the head watches the bobber partly turned to it (the face stays toward the
// viewer) and a little further down; after a nibble it turns right at it and dips more. Looking at the viewer, it comes
// up past level, as the view is from above.
const BOBBER_LOOK = { turn: 0.6, pitch: 0.15 };
const NIBBLE_PITCH = 0.25;
const VIEWER_PITCH = -0.4;
const EYE_HEIGHT = 28; // standing, above the ground (units)
const FISH_CHANCE = 0.35; // when the wander timer is up and the cooldown is over
const FISH_COOLDOWN = 8 * 60;
const ROD_ARM = -0.9; // right arm angle while holding the rod out
const ROD_ARM_OUT = -0.2; // and a little out to the side (rad)
const ROD_TURN = -0.45; // the rod turned toward the right hand's side (rad), so the body does not hide it
const SIT_DROP = 2; // how far the body goes down to sit on the chair (units)
/** The space fishing takes around the feet, in CSS px: the seated character (the rod tip up to 115 px above the feet at the top of the cast) and the island seen at the tilt. */
const FISH_SPACE = {
	left: Math.min(-34, ISLAND.left * PX),
	top: Math.min(-115, ISLAND.far * DEPTH * PX),
	right: ISLAND.right * PX,
	bottom: (ISLAND.near * DEPTH + ISLAND.depth * Math.cos(TILT)) * PX,
};
/** The space a bed takes around the feet, the pillow left, in CSS px: the character sitting on it, and its own feet in front. */
const BED_SPACE = { left: BED_LEFT * PX, top: -105, right: BED_RIGHT * PX, bottom: 6 };
const ICON_GAP = 10;
const SPOT_GRID = 40; // spots looked at all over the screen are this far apart (px)

/** Laying (or taking apart) `count` parts of the pond, `time` seconds in: the right arm's angle, how many parts are done,
 * and which one the swing is on. */
function laying(time: number, count: number) {
	const { ready, reach } = LAY_ARM;
	if (time < LAY_READY) return { arm: ready * smooth(time / LAY_READY), done: 0, at: 0 };
	const q = (time - LAY_READY) / LAY_SWING, i = Math.floor(q);
	if (i < count) return { arm: ready + (reach - ready) * Math.sin(Math.PI * (q - i)) ** 2, done: i + (q - i >= 0.5 ? 1 : 0), at: i }; // down at the swing's furthest
	return { arm: ready * (1 - smooth(Math.min(1, (q - count) * (LAY_SWING / LAY_READY)))), done: count, at: count - 1 };
}

/** A change of state blends from the drawn pose to the new one, turning no joint faster than this (rad/s), within these times (s). */
const BLEND_SPEED = 4;
const BLEND_MIN = 0.25;
const BLEND_MAX = 0.5;
/** Meanwhile each joint goes on at the speed it had, at most this fast (rad/s; units/s for positions), slowing by half every CARRY_HALF_LIFE (s). */
const CARRY_HALF_LIFE = 0.05;
const CARRY_TURN_MAX = 8;
const CARRY_MOVE_MAX = 30;
/** How fast (1/s) the head follows where it leads a turn and where it looks around: it starts and stops smoothly. */
const HEAD_LEAD_RATE = 12;
const LOOK_RATE = 4;
/** The vanilla sneak pose (skinview3d's CrouchAnimation fully down) as offsets, shifted forward 3.45 units so the legs stay
 * where they are and the feet never slide: the crouch reaction, a jump, and a short dip on landing. */
const SNEAK = { bodyX: 0.4538, bodyY: -2.1037, bodyZ: 1.3256, headY: -3.6183, headZ: 3.45, armX: 0.4104, armY: -2.5394, armZ: 3.6183 };

/** The rotations and positions of some parts: to put them back, or to pose them between two poses. */
class Pose {
	private readonly e: Euler[];
	private readonly q: Quaternion[];
	private readonly p: Vector3[];
	private readonly near: Quaternion[]; // where mix() went last, as it was signed
	constructor(private readonly parts: Object3D[]) {
		this.e = parts.map(() => new Euler());
		this.q = parts.map(() => new Quaternion());
		this.p = parts.map(() => new Vector3());
		this.near = parts.map(() => new Quaternion());
	}
	read() {
		this.parts.forEach((o, i) => {
			this.e[i].copy(o.rotation);
			this.q[i].copy(o.quaternion);
			this.p[i].copy(o.position);
		});
	}
	copy(other: Pose) {
		this.parts.forEach((_, i) => {
			this.e[i].copy(other.e[i]);
			this.q[i].copy(other.q[i]);
			this.near[i].copy(other.q[i]);
			this.p[i].copy(other.p[i]);
		});
	}
	/** Put the parts back as read, with the same Euler angles, which later writes of single angles build on. */
	write() {
		this.parts.forEach((o, i) => {
			o.rotation.copy(this.e[i]);
			o.position.copy(this.p[i]);
		});
	}
	/** Put one part back as read. */
	writePart(part: Object3D) {
		const i = this.parts.indexOf(part);
		part.quaternion.copy(this.q[i]);
		part.position.copy(this.p[i]);
	}
	/**
	 * Pose the parts between this pose (w = 0) and `to` (w = 1): each joint the way round that was shorter when this pose was
	 * copied, and then the same way, however far `to` moves on (the short way would flip past half a turn).
	 */
	mix(to: Pose, w: number) {
		this.parts.forEach((o, i) => {
			const a = this.q[i], b = this.near[i], sign = b.dot(to.q[i]) < 0 ? -1 : 1;
			b.set(sign * to.q[i].x, sign * to.q[i].y, sign * to.q[i].z, sign * to.q[i].w);
			const half = Math.acos(clamp(a.dot(b), -1, 1)), sin = Math.sin(half);
			const ka = sin > 1e-4 ? Math.sin((1 - w) * half) / sin : 1 - w, kb = sin > 1e-4 ? Math.sin(w * half) / sin : w;
			o.quaternion.set(ka * a.x + kb * b.x, ka * a.y + kb * b.y, ka * a.z + kb * b.z, ka * a.w + kb * b.w).normalize();
			o.position.lerpVectors(this.p[i], to.p[i], w);
		});
	}
	maxAngle(to: Pose) {
		return Math.max(...this.q.map((q, i) => q.angleTo(to.q[i])));
	}
	/** How each part moved from `before` to this pose over dt: turning (axis times rad/s) and moving (units/s), each capped. */
	velocity(before: Pose, dt: number, turn: Vector3[], move: Vector3[], maxTurn: number, maxMove: number) {
		this.q.forEach((q, i) => {
			delta.copy(before.q[i]).invert().premultiply(q); // q = delta * before
			if (delta.w < 0) delta.set(-delta.x, -delta.y, -delta.z, -delta.w); // the short way round
			const angle = 2 * Math.acos(Math.min(1, delta.w));
			if (angle < 1e-6) turn[i].set(0, 0, 0);
			else turn[i].set(delta.x, delta.y, delta.z).multiplyScalar(Math.min(angle / dt, maxTurn) / Math.sin(angle / 2));
			move[i].subVectors(this.p[i], before.p[i]).divideScalar(dt).clampLength(0, maxMove);
		});
	}
	/** Carry the parts on at those speeds for dt. */
	advance(turn: Vector3[], move: Vector3[], dt: number) {
		this.q.forEach((q, i) => {
			const w = turn[i].length();
			if (w > 0) q.premultiply(delta.setFromAxisAngle(axis.copy(turn[i]).divideScalar(w), w * dt));
			this.p[i].addScaledVector(move[i], dt);
		});
	}
}
const delta = new Quaternion();
const axis = new Vector3();

/** Walking arms and head: the arms swing against the legs (which point at the feet) and the head sways a little, as skinview3d's walk does. */
class WalkSwing extends PlayerAnimation {
	phase = 0; // the steps' phase: the legs pass each other at every multiple of PI
	protected animate(player: PlayerObject) {
		const s = player.skin, t = this.phase;
		s.rightArm.rotation.x = -ARM_SWING * s.rightLeg.rotation.x;
		s.leftArm.rotation.x = -ARM_SWING * s.leftLeg.rotation.x;
		s.rightArm.rotation.z = Math.cos(t + Math.PI) * 0.03 - ARM_OUT;
		s.leftArm.rotation.z = Math.cos(t) * 0.03 + ARM_OUT;
		s.head.rotation.y = Math.sin(t / 4) * 0.2;
		s.head.rotation.x = Math.sin(t / 5) * 0.1;
	}
}

/** Standing arms rest a little out from the body; Breathing sways them on top. */
class Stand extends PlayerAnimation {
	protected animate(player: PlayerObject) {
		player.skin.rightArm.rotation.z = -ARM_OUT;
		player.skin.leftArm.rotation.z = ARM_OUT;
	}
}

/** Still, the character breathes: each breath nods the head up a little and lifts the shoulders, and each free arm sways
 * at its own pace, out of step with the breath and with the other arm. Drawn on top of the pose. */
class Breathing {
	private breath = Math.random() * 2 * Math.PI;
	private breathRate = (2 * Math.PI) / BREATH_SECONDS;
	private readonly sway = ARM_SWAY_SECONDS.map((pair) => pair.map(() => Math.random() * 2 * Math.PI)); // [out, forward] phases per arm
	private readonly amount = [0, 0, 0]; // breath, right arm, left arm: eased toward what the state allows

	/** `want`: how much of the breath and of each arm's sway (right, left) the state allows, 0 to 1; `forward`: the arms sway forward too. */
	apply(player: PlayerObject, want: number[], forward: boolean, dt: number) {
		this.breath += this.breathRate * dt;
		if (this.breath >= 2 * Math.PI) {
			this.breath -= 2 * Math.PI;
			this.breathRate = (2 * Math.PI) / (BREATH_SECONDS * between(0.85, 1.15));
		}
		const ease = 1 - Math.exp(-6 * dt);
		want.forEach((w, i) => (this.amount[i] += (w - this.amount[i]) * ease));
		const s = player.skin, b = ((1 - Math.cos(this.breath)) / 2) * this.amount[0];
		s.head.rotation.x -= BREATH_HEAD * b;
		[s.rightArm, s.leftArm].forEach((arm, i) => {
			const out = i ? 1 : -1, phase = this.sway[i];
			phase.forEach((p, k) => (phase[k] = (p + ((2 * Math.PI) / ARM_SWAY_SECONDS[i][k]) * dt) % (2 * Math.PI)));
			arm.rotation.z += out * (BREATH_ARMS * b + ARM_SWAY.out * Math.cos(phase[0]) * this.amount[i + 1]);
			if (forward) arm.rotation.x += ARM_SWAY.forward * Math.sin(phase[1]) * this.amount[i + 1];
		});
	}
}

/** A click reaction, posed from its keys (see REACT_VARY) on top of standing; the legs stay on the feet. */
class Reacting extends PlayerAnimation {
	private reaction: Reaction = "wave";
	lift = 0; // a jump's height off the ground (units)
	air = -1; // how far through the air it is: 0 to 1 off the ground, less before, more after
	private keys: number[][] = NOD_KEYS;
	private size = 1;
	private readonly v = [0, 0, 0, 0];
	private readonly rest: Pose;

	constructor(player: PlayerObject) {
		super();
		const s = player.skin;
		this.rest = new Pose([s.head, s.body, s.rightArm, s.leftArm]);
	}

	/** Start from the joints as they are, just reset; the pace and size change each time. */
	begin(reaction: Reaction) {
		this.reaction = reaction;
		this.rest.read();
		this.progress = this.lift = 0;
		this.air = -1;
		this.speed = between(1 - REACT_VARY, 1 + REACT_VARY);
		this.size = between(1 - REACT_VARY, 1 + REACT_VARY);
		this.keys = reaction === "wave" ? waveKeys(Math.random() < 0.5 ? 2 : 3) : reaction === "swing" ? SWING_KEYS : reaction === "crouch" ? CROUCH_KEYS : reaction === "nod" ? NOD_KEYS : JUMP_KEYS;
	}

	get done() {
		return this.progress >= this.keys[this.keys.length - 1][0];
	}

	protected animate(player: PlayerObject, delta: number) {
		const s = player.skin, t = this.progress + delta, v = keyed(this.keys, t, this.size, this.v); // the pose at the frame's end
		this.rest.write();
		s.rightArm.rotation.z = -ARM_OUT;
		s.leftArm.rotation.z = ARM_OUT;
		switch (this.reaction) {
			case "wave":
				s.rightArm.rotation.x = v[0];
				s.rightArm.rotation.z = v[1];
				break;
			case "swing":
				s.rightArm.rotation.x = v[0];
				s.rightArm.rotation.z = v[1];
				s.leftArm.rotation.x = v[2];
				// The shoulders turn and take the arms along; the head turns half as far.
				s.body.rotation.y = v[3];
				s.head.rotation.y = v[3] / 2;
				s.rightArm.position.z = 5 * Math.sin(v[3]);
				s.leftArm.position.z = -5 * Math.sin(v[3]);
				break;
			case "crouch":
				sneak(s, v[0]);
				break;
			case "nod":
				s.head.rotation.x = v[0];
				break;
			case "jump": {
				sneak(s, v[0]);
				const air = this.air = (t - JUMP_UP) / JUMP_AIR;
				this.lift = air > 0 && air < 1 ? 4 * JUMP_HEIGHT * this.size * air * (1 - air) : 0;
				break;
			}
		}
	}
}

/**
 * Falling asleep side-on: sit down (the straight legs swing forward, the heels sliding), turn the head to the viewer, lie back.
 * Or in a bed behind it, facing the viewer first (see BED_SLEEP_KEYS). Asleep, the chest rises and falls and Zs float up from the head. Waking: sit up, stretch, stand. Reduce motion leaves
 * out the stretch and the breathing and keeps the Zs still.
 */
class Sleeping {
	private phase: "down" | "undo" | "asleep" | "wake" = "down"; // undo: woken while sitting down, it plays back
	private t = 0; // time into the phase (s)
	private zt = 0; // time asleep (s): the breath and the Zs
	private side = 1; // the head turns this way (as rotation.y) to face the viewer; the Zs drift that way on screen
	private readonly v = [0, 0, 0, 0, 0, 0]; // sit, head, lie, stretch, onto the bed, under the blanket
	inBed = false;
	/** What it does now and then, asleep. */
	readonly dreams = new Dreams();
	private breath = 0; // how far the chest is up (units)
	private pull = 0; // how far the arms are up at the blanket (rad)
	readonly zs: Sprite[];

	constructor() {
		const map = zTexture();
		this.zs = [0, 1, 2].map(() => new Sprite(new SpriteMaterial({ map, transparent: true, depthWrite: false })));
		this.hide();
	}

	begin(side: number, inBed: boolean) {
		this.phase = "down";
		this.t = this.zt = 0;
		this.side = side;
		this.inBed = inBed;
		this.dreams.begin();
		this.v.fill(0); // the first row: the pose is drawn before the first update
	}

	wake() {
		if (this.phase === "down") this.phase = "undo";
		else if (this.phase === "asleep") {
			this.phase = "wake";
			this.t = 0;
		}
	}

	/** Seconds slept so far; 0 while lying down or getting up. */
	get slept() {
		return this.phase === "asleep" ? this.zt : 0;
	}

	private get wakeKeys() {
		return this.inBed ? BED_WAKE_KEYS : WAKE_KEYS;
	}

	/** Back on the feet, and still: nothing to carry on into the next state. */
	get done() {
		return (this.phase === "undo" && this.t <= -SLEEP_HOLD) || (this.phase === "wake" && this.t >= this.wakeKeys[this.wakeKeys.length - 1][0] + SLEEP_HOLD);
	}

	/** In a bed, which way the body faces: from the viewer (0) to along the bed, as the head turns back to the viewer. */
	get yaw() {
		return (-this.side * this.v[1] * Math.PI) / 2;
	}

	/** How far the hips are from the ground in front of the bed (0) to the bed (1). */
	get onBed() {
		return this.v[4];
	}

	/** Anything but lying still: drawn more often then. */
	get moving() {
		return this.phase !== "asleep" || this.dreams.moving;
	}

	/** Move the blanket along with it. */
	cover(bed: Bed) {
		const { kick, push } = this.dreams, over = this.pull * smooth(clamp((this.v[5] - 0.36) / 0.14, 0, 1));
		// From the blanket's edge (0) below the shoulders to the foot end (1); the hips are at 0.4.
		bed.cover(1 - this.v[5], 1, (x) => overHands(4 + 20 * x, over) + this.breath * (1 - smooth(clamp((x - 0.4) / 0.3, 0, 1))) + (x < 0.4 ? push * (1 - x / 0.4) : HIPS_TO_FEET * Math.sin(kick) * ((x - 0.4) / 0.6)));
	}

	update(dt: number, calm: boolean) {
		this.dreams.update(dt, this.phase === "asleep", calm);
		if (this.phase === "asleep") {
			this.zt += dt;
			return;
		}
		if (this.phase === "wake") this.zt += dt;
		this.t += this.phase === "undo" ? -UNDO_SPEED * dt : dt;
		const down = this.inBed ? BED_SLEEP_KEYS : SLEEP_KEYS;
		keyed(this.phase === "wake" ? this.wakeKeys : down, this.t, 1, this.v);
		if (this.phase === "down" && this.t >= down[down.length - 1][0]) {
			this.phase = "asleep";
			this.t = 0;
		}
	}

	/** Pose the parts; footY: the body group's height standing. */
	pose(player: PlayerObject, body: Object3D, footY: number, calm: boolean) {
		const s = player.skin, [sit, head, lie] = this.v, stretch = calm ? 0 : this.v[3];
		player.resetJoints();
		const legs = (sit * Math.PI) / 2;
		if (this.inBed) {
			const leg = footY - 4; // see sitHeight
			body.position.set(BED_BACK * this.onBed * Math.sin(this.yaw), leg + (BED_TOP + SEAT - leg) * sit + BED_HOP * Math.sin(Math.PI * this.onBed) + 4, -BED_BACK * this.onBed * Math.cos(this.yaw));
		} else body.position.y = sitHeight(footY, sit);
		// Leaning back turns the body about the hip joints; the legs stay on the ground.
		const back = (lie * Math.PI) / 2, c = Math.cos(back), sn = Math.sin(back);
		player.rotation.x = -back;
		player.position.set(0, -4 + 4 * c + 0.1 * sn, -0.1 - 4 * sn + 0.1 * c);
		s.rightLeg.rotation.x = s.leftLeg.rotation.x = back - legs;
		const { dreams } = this, look = (head * dreams.face * Math.PI) / 2; // lying, the head can roll either way
		s.head.rotation.y = this.side * look;
		s.head.rotation.x = -0.35 * stretch + dreams.nod * lie; // looking up while stretching
		// resetJoints leaves this; lying, the big head rests on the ground beside the thinner body, and rolls over its edges.
		s.head.position.set(0, 0, (2.2 + 4 * (Math.abs(Math.cos(look)) + Math.abs(Math.sin(look)) - 1)) * lie);
		const pull = (this.pull = BLANKET_ARMS * Math.sin(Math.PI * Math.min(1, this.v[5] / 0.65))); // down again before it has settled
		s.rightArm.rotation.x = s.leftArm.rotation.x = -0.25 * sit * (1 - lie) - 2.65 * stretch - pull; // hands on the thighs, overhead, or at the blanket
		const armsOut = ARM_OUT * (1 - this.v[5]) + 0.25 * stretch; // close in under the blanket
		s.rightArm.rotation.z = -armsOut;
		s.leftArm.rotation.z = armsOut;
		sneak(s, 0.4 * Math.sin(Math.PI * sit) * (1 - lie)); // leaning forward while sitting down or getting up
		const far = this.side < 0 ? s.leftArm : s.rightArm; // the arm away from the viewer, where it hides nothing
		far.rotation.x -= dreams.reach;
		s.rightLeg.rotation.x -= dreams.kick;
		s.leftLeg.rotation.x -= 0.4 * dreams.kick;
		const b = this.breath = calm ? 0 : (SLEEP_BREATH.rise * lie * (1 - Math.cos((2 * Math.PI * this.zt) / SLEEP_BREATH.seconds))) / 2;
		for (const part of [s.body, s.rightArm, s.leftArm]) part.position.z += b;
		s.head.position.z += 0.6 * b;
	}

	/** Float the Zs up from the drawn head; they fade out on waking. */
	placeZs(root: Object3D, head: Object3D, calm: boolean) {
		head.updateWorldMatrix(true, false);
		const at = head.localToWorld(zAt.set(0, 4, 0));
		const fade = this.phase === "asleep" ? 1 : this.phase === "wake" ? 1 - this.t / 0.4 : 0;
		this.zs.forEach((z, i) => {
			const since = this.zt - i * Z_EVERY;
			z.visible = fade > 0 && since >= 0;
			if (!z.visible) return;
			const u = calm ? 0.15 + 0.3 * i : (since % Z_SECONDS) / Z_SECONDS; // 0 to 1 through its rise
			const sway = calm ? 0 : 0.8 * Math.sin(3 * Math.PI * u);
			z.position.set(at.x + this.side * (2 + 9 * u) + sway, at.y + 6 + 16 * u, at.z);
			root.worldToLocal(z.position);
			z.scale.setScalar(3 + 2 * u);
			(z.material as SpriteMaterial).opacity = fade * (calm ? 1 : Math.min(1, u / 0.15, (1 - u) / 0.4));
		});
	}

	hide() {
		for (const z of this.zs) z.visible = false;
	}

	get forChecks() {
		return { phase: this.phase, t: this.t, zt: this.zt, dream: this.dreams.forChecks, v: [...this.v], zs: this.zs.map((z) => [z.position.x, z.position.y, z.visible ? (z.material as SpriteMaterial).opacity : 0, z.scale.x]) };
	}
}
const zAt = new Vector3();

/** The wave's keys with this many waves. */
function waveKeys(waves: number) {
	const keys = [[0, 0, -ARM_OUT], [WAVE_RAISE, ...WAVE_UP]];
	let t = WAVE_RAISE;
	for (let i = 0; i < waves; i++) for (const to of WAVE_TO) keys.push([(t += WAVE_HALF), ...to]);
	keys.push([t + WAVE_LOWER, 0, -ARM_OUT]);
	return keys;
}

/**
 * The body group's height with the straight legs swung forward by k of a right angle (0 standing, 1 sitting on the ground):
 * the hips come down as far as the legs let them, the heels sliding along the ground.
 */
function sitHeight(footY: number, k: number) {
	const legs = (k * Math.PI) / 2, leg = footY - 4; // the hip joints are 4 units below the group's origin; standing, a leg's length up
	return leg * Math.cos(legs) + SEAT * Math.sin(legs) + 4;
}

/** Lean toward the sneak pose by k (0 to 1), on top of the pose. */
function sneak(s: SkinObject, k: number) {
	s.body.rotation.x += SNEAK.bodyX * k;
	s.body.position.y += SNEAK.bodyY * k;
	s.body.position.z += SNEAK.bodyZ * k;
	s.head.position.y += SNEAK.headY * k;
	s.head.position.z += SNEAK.headZ * k;
	for (const arm of [s.rightArm, s.leftArm]) {
		arm.rotation.x += SNEAK.armX * k;
		arm.position.y += SNEAK.armY * k;
		arm.position.z += SNEAK.armZ * k;
	}
}

const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export class Character {
	readonly root = new Group(); // place on screen and facing
	readonly player = new PlayerObject();
	private readonly swing = new Group(); // pivot for dangling while held
	private readonly hang = new Group();
	private readonly body = new Group(); // its height: footY + bodyRise, set once a frame in update (asleep, by Sleeping)
	private readonly shadow: Mesh;
	private readonly skinCanvas = drawDefaultSkin();
	private readonly texture = finish(new CanvasTexture(this.skinCanvas));
	private readonly idle = new Stand();
	private readonly walk = new WalkSwing();
	// The feet on the ground (in units, see steps.ts), and this frame's walk for them.
	private readonly steps = new Steps();
	private feetReady = false; // false: stand the feet under the hips first
	private legsOnFeet = false; // the feet were planted before this frame: the legs follow them, unblended
	private feetKept = false; // the feet were planted when the running blend began, with no leg still on its way to them
	private readonly ground = new Vector2();
	private readonly hipSpot = new Vector2(); // the hips on the ground, when the weight is on one foot
	private readonly walking: Walk = { dir: new Vector2(), heading: 0, stride: 0, goal: null };
	private readonly goal = new Vector2();
	// Arriving: time into the ease to rest (-1: not yet), the distance it started from (ground px), and its length (s).
	private stopTime = -1;
	private stopFrom = 0;
	private stopLength = 0;
	private readonly reacting = new Reacting(this.player);
	private anim: PlayerAnimation = this.idle;
	// Blending: the pose the state set (raw), the pose last drawn (shown), and where the running blend started (from),
	// which goes on for a moment the way the joints were moving.
	private readonly posed = [this.player.skin.head, this.player.skin.body, this.player.skin.rightArm, this.player.skin.leftArm, this.player.skin.rightLeg, this.player.skin.leftLeg, this.player, this.body];
	private readonly raw = new Pose(this.posed);
	private readonly shown = new Pose(this.posed);
	private readonly from = new Pose(this.posed);
	// The pose drawn the frame before `shown` and the time between the two (s): how the joints were moving.
	private readonly before = new Pose(this.posed);
	private beforeDt = 1;
	private readonly carryTurn = this.posed.map(() => new Vector3());
	private readonly carryMove = this.posed.map(() => new Vector3());
	private blendTime = 0;
	private blendLength = -1; // seconds; -1: no blend, 0: one starts on the next frame
	private rawSaved = false; // the parts hold the drawn pose, and raw the state's own
	// Dip toward the sneak pose after landing: time into it (-1: none), its length (s) and depth.
	private dipTime = -1;
	private dipLength = 0.3;
	private dipDepth = 0;
	private readonly headLead = new Spring(); // head turned ahead of the body (rad)
	private hipDrop = 0; // hips lowered with each step (units)
	private state: State = "idle";
	private stateTime = 0;
	private reaction: Reaction = "wave";
	private lastReaction: Reaction | null = null;
	/** Feet position in CSS px. */
	readonly pos = { x: 0, y: 0 };
	private target = { x: 0, y: 0 };
	private area: Area = { left: 0, top: 0, right: 0, bottom: 0 };
	private windows: AppWindow[] = [];
	private ledges: Ledge[] = [];
	private ledge: Ledge | null = null; // the window's edge it stands on, or falls to
	private rideSpeed = 0; // how fast that window carries it (CSS px/s)
	private readonly rideWay = new Vector2(); // and which way, right and down (CSS px/s)
	// The trip it walks to or is on; on it, where in it, and the jump: from and to (CSS px across), how high it starts (units), its upward speed and length.
	private trip: Climb | Leap | null = null;
	private tripPhase: TripPhase = "turn";
	private hop = { from: 0, to: 0, height: 0, speed: 0, length: 0 };
	private stops: number[] = []; // after it, more jumps: to these places across (CSS px)
	private readonly ladder = new Ladder();
	// To another screen: flying off this one; how it came in last; after a peek in at the edge, where it walks to, in how long (s), and whether it waves first.
	private leaving = false;
	private entrance: Entrance | null = null;
	private comeIn: { x: number; y: number; after: number; wave: boolean } | null = null;
	private hurry = 1; // this walk's speed, in walking speeds
	/** It has left the screen (see leave). */
	onGone: () => void = () => {};
	private yaw = 0;
	private targetYaw = 0;
	// The running turn: from and to (unwrapped), time into it and its length (s).
	private turnFrom = 0;
	private turnTo = 0;
	private turnTime = 0;
	private turnLength = 0;
	private turnStart = 0; // turning speed when the turn began (rad/s), carried into it
	private turnRate = 0; // turning speed last frame (rad/s)
	private readonly headYaw = new Spring();
	private headTarget = 0;
	private readonly headPitch = new Spring(); // looking up (less than 0) or down
	private lookPitch = 0;
	private readonly breathing = new Breathing();
	// Weight on one foot: the hips' sideways offset (units), where it goes, the side it went to last (-1, 0, 1), and the time to the next move (s).
	private readonly weight = new Spring();
	private weightTarget = 0;
	private weightSide = 0;
	private weightTimer = 0;
	private lookTimer = LOOK_AFTER;
	private arrivalLook = false; // look to one side once, just after a walk
	private wanderTimer = 0;
	private lastInput = performance.now();
	private readonly footY: number;
	private readonly sleeping = new Sleeping();
	private nameTag: NameTagObject | null = null;
	private skinModel: SkinModel = "auto";
	private readonly box = new Box3();
	private readonly corner = new Vector3();
	// Held: the cursor, the pivot height, an offset eased away after the grab, and the swing.
	private hold = { x: 0, y: 0 };
	private grabOff = { x: 0, y: 0 };
	private pivotH = BODY_MID; // also what a lean (pitch) turns around on the ground, as after a fall
	private lift = 0;
	private liftV = 0;
	private theta = 0;
	private thetaV = 0;
	private pitch = 0; // leaning forward or back (rad): a hurt stagger, or a tumble's lean after a catch
	private lastX = 0;
	private lastY = 0;
	private vx = 0;
	private vy = 0;
	// Right arm, left arm, right leg, left leg: the angle each hangs at on screen (rad, unwrapped like theta) and its speed.
	private readonly limbs = [
		{ arm: true, side: -1, psi: 0, v: 0 },
		{ arm: true, side: 1, psi: 0, v: 0 },
		{ arm: false, side: -1, psi: 0, v: 0 },
		{ arm: false, side: 1, psi: 0, v: 0 },
	];
	private headPsi = 0; // the head's angle on screen, lagging like the limbs
	private headV = 0;
	private twist = 0; // the body turned toward where the hand moves (rad)
	private twistV = 0;
	private kickPhase = 0;
	// Thrown: velocity along the ground (CSS px/s), the tumble, and what happens on the ground afterward.
	private gv = { x: 0, y: 0 };
	private readonly spinQ = new Quaternion(); // the body's turn while dropped or thrown
	private readonly spinW = new Vector3(); // its spin (rad/s)
	private readonly lieQ = new Quaternion();
	private readonly flopFrom = new Quaternion();
	private lieSide = 1; // lying face down with the head to the left (1) or right (-1)
	private hard = false; // a throw: tumbles, bounces, falls flat and gets up
	private grounded = false;
	private groundTime = 0;
	private screens: { x: number; y: number; w: number; h: number }[] = []; // the other screens' work areas, from the page's corner (CSS px)
	private pastTime = 0; // how long a throw has been past the page's left or right edge (s)
	private toes = { x: 0, y: 0, to: 0 }; // where the toes stay while getting up: screen x (px) and height (units); and the x they shuffle to
	// Landing hurts by the release speed and a low arc, as before throws flew high.
	private hitV = { x: 0, y: 0 };
	private hitLift = 0;
	private releaseSpeed = 0; // for checks
	private readonly rot = new Matrix4();
	private readonly toRoot = new Matrix4();
	private readonly partM = new Matrix4();
	private readonly turnQ = new Quaternion();
	private readonly offset = new Vector3();
	private readonly euler = new Euler();
	private thrown = false; // in the air after a throw or off a window, before the first touchdown
	private hurtPending = false;
	private hp = MAX_HP;
	private clock = 0; // seconds since start
	private heartsUntil = 0;
	private flashUntil = 0;
	private readonly skinMaterials = new Set<MeshStandardMaterial>();
	// Food in the right hand and the bits that fly off it.
	private readonly hand = new Group();
	private foods = FOODS.map((art) => ({ art, mesh: itemMesh(art) }));
	private food = this.foods[0];
	private readonly crumbs = new Crumbs();
	private eatPhase: EatPhase = "out";
	private phaseTime = 0;
	private healTimer = 0;
	private biteTime = 0;
	private biteLength = 0;
	private biteSize = 0;
	private bitten = false; // this bite's crumbs are out
	private foodAway = -1; // time into shrinking the food away after eating was cut short; -1: not
	private readonly mouth = new Vector3();
	// Fishing gear and progress.
	private readonly gear = new FishingGear();
	/** Pond, bobber, line, caught fish, ladder and bed, in world space; the page adds them to the scene. */
	readonly props = this.gear.props;
	private fishPhase: FishPhase = "build";
	private fishWait = 0;
	private catches = 0;
	private catchGoal = 0;
	private fishWave = -1; // time into a wave while fishing; -1: not waving
	private glancing = false; // fishing, the head is off the bobber: at the viewer or around
	private nibbles: number[] = []; // times into the wait (s)
	private fishLookTimer = 0;
	private nextFishAt = 0; // clock time
	// To sleep: the bed, where its pillow goes (1: left, -1: right), and whether there is room for one.
	private readonly bed = new Bed();
	private bedPhase: BedPhase = "lay";
	private bedWay = 1;
	private bedPlan: "none" | "asking" | "floor" = "none"; // asking: for the desktop icons; floor: no room for a bed, so it sleeps on the ground
	private askedAt = 0; // clock time
	private arrival: State | null = null; // what to do at the end of a walk
	private readonly spot = new Vector3(); // where the bobber lands
	private readonly tip = new Vector3();
	private readonly handAt = new Vector3();
	private readonly hip = new Vector3();
	private readonly releaseAt = new Vector3(); // where the bobber left the rod
	private readonly look = new Vector3();
	/** Fishing or going to bed would start now: the page finds the desktop icons and calls gotIcons. */
	onWantIcons: () => void = () => {};
	// Control mode: keys held down, running, steering with keys, and a hop in progress (-1: none).
	private controlled = false;
	private readonly keys = new Set<string>();
	private run = false;
	private steering = false;
	private hopTime = -1;
	private jumping = false; // in a jump on its own feet, not down yet
	private attending = false; // the action wheel is open
	private asked: Action | null = null; // what the wheel or the tray asked for, to do when next idle; "sleep" stays until woken from that nap
	private oneFish = false; // asked to fish: catch one, then pack up
	private reactLater: Reaction | null = null; // a click while climbing or jumping, for when it is there
	private readonly springs = new Limbs(); // arms, legs and head on springs over the pose
	private landKind: Landing | null = null; // set on touching down from a fall: how it catches itself once on the ground
	private lastLanding: Landing | null = null;
	private sitTime = 0; // sat down hard this long (s), up after sitFor
	private hurtKind: Hurt | null = null; // the hurt shown last
	private hurtFor = 0.6; // and how long (s)
	private hurtSway = 0; // dizzy: where the sway starts round (rad)
	private sitFor = 0;
	private landing: { kind: Landing; time: number; length: number; from: { x: number; y: number }; way: { x: number; y: number }; rub: boolean; stepping: boolean } | null = null;
	/** Asked to fish, but there is no room for the pond, or the desktop icons are unknown. */
	onNoSpot: () => void = () => {};
	private bodyRise = 0; // this frame, how far the state and a hop raise the body above standing (seated: lower)
	onStateChange: (state: State) => void = () => {};

	constructor(private readonly settings: Settings) {
		this.player.skin.map = this.texture;
		this.player.skin.modelType = "default";
		this.player.backEquipment = null;
		this.player.cape.visible = false;
		this.player.ears.visible = false;
		this.body.add(this.player);
		this.hang.add(this.body);
		this.swing.add(this.hang);
		this.root.add(this.swing);
		this.root.rotation.x = TILT;
		this.player.skin.traverse((o) => {
			if (o instanceof Mesh && o.material instanceof MeshStandardMaterial) this.skinMaterials.add(o.material);
		});
		this.footY = -new Box3().setFromObject(this.player).min.y;
		this.hand.position.set(0, -10.5, 1); // the right hand, in the arm's space
		for (const f of this.foods) {
			f.mesh.visible = false;
			this.hand.add(f.mesh);
		}
		this.player.skin.rightArm.add(this.hand);
		this.hand.add(this.gear.rod);
		this.root.add(this.gear.chair);
		this.props.add(this.ladder.group, this.bed.group);
		this.body.add(this.crumbs.group);
		this.body.position.y = this.footY;

		// Soft shadow on the ground; it stays put when the character jumps.
		this.shadow = new Mesh(new CircleGeometry(7, 16), new MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.22, depthWrite: false }));
		this.shadow.rotation.x = -Math.PI / 2;
		this.shadow.position.y = 0.05;
		this.root.add(this.shadow);

		for (const z of this.sleeping.zs) this.root.add(z);
		this.resetWander();
		this.shown.read();
		this.before.copy(this.shown);
	}

	/** The drawn rotation (quaternion x, y, z, w) and position of the head, body, arms, legs and body group, for checks. */
	get poseForChecks() {
		const s = this.player.skin;
		return [s.head, s.body, s.rightArm, s.leftArm, s.rightLeg, s.leftLeg, this.body].map((o) => [...o.quaternion.toArray(), ...o.position.toArray()]);
	}

	/** Falling asleep or waking: the phase, its values and the Zs (root x, y, opacity, size), for checks. */
	get sleepForChecks() {
		return this.state === "sleep" ? this.sleeping.forChecks : null;
	}

	/** The bed: the plan for it, what is being done with it, whether it stands there, and where on screen (CSS px), for checks. */
	get bedForChecks() {
		const { min, max } = new Box3().setFromObject(this.bed.group), out = this.bed.out;
		return { plan: this.bedPlan, phase: this.state === "bed" ? this.bedPhase : null, out, rect: this.bed.group.visible ? [min.x * PX, -max.y * PX, (max.x - min.x) * PX, (max.y - min.y) * PX] : null };
	}

	/** Which way the body faces and is turning to (radians), for checks. */
	get facingForChecks() {
		return { yaw: this.yaw, target: this.targetYaw, footY: this.footY };
	}

	/** The head, body, arms and legs as drawn, in the root's space, for checks: how high the lowest corner is above the ground,
	 * the center (units) and the rotation (quaternion x, y, z, w). */
	get partsForChecks() {
		const s = this.player.skin, toRoot = this.toRoot.copy(this.root.matrixWorld).invert();
		const at = new Vector3(), q = new Quaternion(), scale = new Vector3();
		return [s.head, s.body, s.rightArm, s.leftArm, s.rightLeg, s.leftLeg].map((part) => {
			const low = this.lowest(part, toRoot);
			this.partM.decompose(at, q, scale);
			this.box.getCenter(at);
			return [low, ...at.toArray(), ...q.toArray()];
		});
	}

	/** How high the lowest corner of a part's outer layer is above the ground as drawn (units), from up-to-date matrices.
	 * toRoot: the root's inverse world matrix. Leaves the box in this.box and the part's matrix in the root in this.partM. */
	private lowest(part: BodyPart, toRoot: Matrix4) {
		const mesh = part.outerLayer as Mesh;
		if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
		return this.box.copy(mesh.geometry.boundingBox!).applyMatrix4(this.partM.multiplyMatrices(toRoot, mesh.matrixWorld)).min.y;
	}

	/** The swing, the joints' lag, and the throw's height and phase, for checks. */
	get swingForChecks() {
		const e = this.euler.setFromQuaternion(this.swing.quaternion);
		return {
			theta: this.theta,
			thetaV: this.thetaV,
			limbs: this.limbs.map((l) => l.psi - this.theta),
			headZ: this.headPsi - this.theta,
			twist: this.twist,
			lift: this.lift,
			liftV: this.liftV,
			pivotH: this.pivotH,
			grounded: this.grounded,
			hard: this.hard,
			groundTime: this.groundTime,
			release: this.releaseSpeed,
			// While dropped: how far the lowest point of the body is off the ground, and where the toes are (screen x px, height units).
			gap: this.state === "drop" ? this.lift + this.pivotH - this.clearance() : 0,
			toes: this.state === "drop" ? [this.pos.x + this.toesOffset().x * PX, this.lift + this.pivotH + this.offset.y] : [0, 0],
			rot: [e.x, e.y, e.z],
			shadow: [this.shadow.scale.x, this.shadow.scale.y],
		};
	}

	/** Held, thrown, jumping, going to bed, stirring in its sleep or carried by a window: the page draws more often then. */
	get fastMotion() {
		return this.state === "held" || this.state === "drop" || this.state === "land" || (this.state === "trip" && this.tripPhase === "hop") || this.state === "bed" || (this.state === "sleep" && this.sleeping.moving) || this.rideSpeed > 10;
	}

	get currentState(): State {
		return this.state;
	}

	/** Set the walkable area; the first call also places the character. */
	setArea(area: Area) {
		const first = this.area.right === 0;
		this.area = area;
		if (first) {
			this.pos.x = area.left + (area.right - area.left) * 0.6;
			this.pos.y = area.top + (area.bottom - area.top) * 0.75;
		}
		const x = clamp(this.pos.x, area.left, area.right), y = clamp(this.pos.y, area.top, area.bottom);
		if (x !== this.pos.x || y !== this.pos.y) this.feetReady = false; // moved into the area: stand again there
		this.pos.x = x;
		this.pos.y = y;
		this.target = { ...this.pos };
		this.place();
		this.setWindows(this.windows);
	}

	/** Where the feet may go now: the screen, or the ledge it is on. */
	private get bounds(): Area {
		const l = this.ledge;
		return l ? { left: l.left, top: l.y, right: l.right, bottom: l.y } : this.area;
	}

	/** The height of the window's edge it is on (CSS px); null on the desktop, or on the way to or from it. */
	get ledgeY() {
		return this.state === "trip" ? null : (this.ledge?.y ?? null);
	}

	/** Standing on its own feet. */
	private get onFeet() {
		return STANDING.includes(this.state) || (this.state === "trip" && TRIP_STANDING.includes(this.tripPhase));
	}

	/** Where among the app windows it belongs: in the hand or the air in front, then right above the window it stands on. */
	get layer(): Place {
		if (this.windows.some((w) => w.stand) && (this.state === "held" || (this.state === "drop" && !this.grounded))) return "front";
		return this.ledge?.id ?? "desktop";
	}

	/** The app windows now, front to back: their top edges are ledges to stand on. */
	setWindows(windows: AppWindow[]) {
		const on = this.ledge;
		const was = on && this.windows.find((w) => w.id === on.id), now = on && windows.find((w) => w.id === on.id);
		this.windows = windows;
		this.ledges = findLedges(windows, this.area);
		if (!on) return;
		if (this.state === "trip") {
			if (was && now?.stand && now.x === was.x && now.y === was.y && now.w === was.w && now.h === was.h) return;
			if (!this.onFeet) return this.fallOff();
			if (this.trip!.kind === "up" || this.tripPhase === "away") this.ledge = null; // it stands on the desktop yet
			this.setState("idle");
			if (!this.ledge) return;
		}
		if (!was || !now?.stand || !this.ride(was, now)) return this.fallOff();
		// Other windows can hide parts of the edge: it walks on the part it is at, and stands still where none is left to see.
		const at = ledgeAt(this.ledges.filter((l) => l.id === on.id), this.pos.x, now.y);
		this.ledge = at ?? { ...on, y: now.y, left: this.pos.x, right: this.pos.x };
		const { left, right } = this.ledge;
		if ((this.state === "walk" || this.state === "turn") && (this.target.x < left || this.target.x > right)) this.setState("idle");
	}

	/** Go along with the window under it, from where it was to where it is now; false when it cannot. */
	private ride(was: AppWindow, now: AppWindow) {
		const { left, top, right, bottom } = this.area;
		if (now.y < top || now.y > bottom) return false;
		const dy = now.y - was.y;
		if (this.state === "drop" && !this.grounded) {
			if (dy) return false; // not on it yet: fall to where it is now
		} else {
			const dx = now.w === was.w ? now.x - was.x : 0; // a window resized at its left does not carry sideways
			if ((dx || dy) && this.rideSpeed < 1 && ARMS_FREE.includes(this.state)) this.springs.vary(); // a new ride
			this.rideSpeed += Math.hypot(dx, dy) / RIDE_TIME;
			if (this.rideSpeed > RIDE_MAX) return false;
			this.rideWay.x += dx / RIDE_TIME;
			this.rideWay.y += dy / RIDE_TIME;
			const x = clamp(this.pos.x + dx, left, right); // where the window leaves the screen, it stays at the edge
			this.target.x += x - this.pos.x;
			this.target.y += dy;
			this.steps.carry(this.ground.set((x - this.pos.x) / PX, dy / (PX * DEPTH)));
			this.pos.x = x;
			this.pos.y = now.y;
			this.place();
		}
		return this.pos.x >= now.x && this.pos.x <= now.x + now.w;
	}

	/** The window under it is gone or too fast: fall to the next window's edge below, or to the bottom of the screen; off a ladder, to its foot. */
	private fallOff() {
		if (this.state === "trip" && this.tripPhase === "climb") this.ledge = null;
		else {
			const scale = PX * Math.cos(TILT), feet = this.pos.y - this.lift * scale; // on screen
			const foot = this.state === "trip" && this.trip?.kind !== "leap" ? this.trip?.ground : undefined; // hopping on or off a ladder
			const below = ledgeBelow(this.ledges, this.pos.x, feet);
			this.ledge = below && (foot === undefined || below.y < foot) ? below : null;
			this.pos.y = this.ledge?.y ?? foot ?? this.area.bottom;
			this.lift = (this.pos.y - feet) / scale; // it stays where it is on screen, high above there
		}
		this.target = { ...this.pos };
		this.place();
		if (this.state !== "drop") {
			this.liftV = 0;
			this.gv = { x: 0, y: 0 };
			this.spinW.set(0, 0, 0);
			this.spinQ.identity();
			this.hurtPending = this.hard = false;
			this.setState("drop");
		}
		this.grounded = false;
		this.thrown = true; // like a throw, landing can hurt
		this.hitV = { x: 0, y: 0 };
		this.hitLift = Math.sqrt(this.liftV ** 2 + 2 * GRAVITY * this.lift);
	}

	/** Load a skin image. Returns false when the image cannot be read (the default skin stays). */
	setSkin(image: HTMLImageElement | null): boolean {
		if (!image) {
			this.skinCanvas.getContext("2d")!.clearRect(0, 0, 64, 64);
			this.skinCanvas.getContext("2d")!.drawImage(drawDefaultSkin(), 0, 0);
		} else {
			// Test on a scratch canvas first: a blocked (tainted) canvas would break WebGL uploads for good.
			const scratch = document.createElement("canvas");
			try {
				loadSkinToCanvas(scratch, image);
				scratch.getContext("2d")!.getImageData(0, 0, 1, 1);
			} catch {
				return false;
			}
			const ctx = this.skinCanvas.getContext("2d")!;
			ctx.clearRect(0, 0, 64, 64);
			ctx.drawImage(scratch, 0, 0);
		}
		this.texture.needsUpdate = true;
		this.setModel(this.skinModel);
		return true;
	}

	/** The game's own block and item textures (data URLs from the host), for fishing, eating, climbing and sleeping: one loading per set,
	 * which rejects naming a texture that did not load (that set keeps the built-in art). */
	useGameTextures(urls: Record<string, string> | null): Promise<void>[] {
		return urls ? [this.gear.useGameTextures(urls), this.useGameFoods(urls), this.ladder.useGameTexture(urls), this.bed.useGameTextures(urls)] : [];
	}

	/** Eat the game's own foods; if any does not load, the built-in ones stay. */
	private async useGameFoods(urls: Record<string, string>) {
		const arts = (await Promise.all(GAME_FOODS.map((path) => gameImage(urls, path)))).map(artFromImage);
		const shown = this.food.mesh.visible ? this.food.mesh.scale.x : -1; // eating right now: swap what is in the hand
		for (const f of this.foods) {
			this.hand.remove(f.mesh);
			f.mesh.geometry.dispose();
			(f.mesh.material as Material).dispose();
		}
		this.foods = arts.map((art) => ({ art, mesh: itemMesh(art, GAME_FOOD_TEXEL) }));
		for (const f of this.foods) {
			f.mesh.visible = false;
			this.hand.add(f.mesh);
		}
		this.food = this.foods[Math.floor(Math.random() * this.foods.length)];
		if (shown >= 0) {
			this.food.mesh.visible = true;
			this.food.mesh.scale.setScalar(shown);
		}
	}

	setModel(model: SkinModel) {
		this.skinModel = model;
		this.player.skin.modelType = model === "auto" ? inferModelType(this.skinCanvas) : model;
	}

	setNameTag(show: boolean, text: string) {
		if (this.nameTag) {
			this.body.remove(this.nameTag);
			this.nameTag.material.map?.dispose();
			this.nameTag.material.dispose();
			this.nameTag = null;
		}
		const label = text.trim();
		if (!show || !label) return;
		this.nameTag = new NameTagObject(label, { font: "bold 48px 'Malgun Gothic', sans-serif", height: 5 });
		this.nameTag.position.y = 20;
		this.body.add(this.nameTag);
	}

	/** Input on the page (used when no host reports system-wide idle time). */
	noteInput() {
		this.syncIdle(0);
	}

	/** Time since the last keyboard or mouse input anywhere on the PC. */
	syncIdle(ms: number) {
		this.lastInput = performance.now() - ms;
		if (ms >= 2000 || this.asked === "sleep") return;
		this.bedPlan = "none";
		if (this.state === "sleep") this.sleeping.wake();
	}

	/** A random reaction, never the same one twice in a row. */
	onClick() {
		if (this.asked === "sleep") this.asked = null;
		this.noteInput();
		if (this.state === "fish") {
			this.waveSeated();
			return;
		}
		const pool = (this.settings.reduceMotion ? CALM_REACTIONS : REACTIONS).filter((r) => r !== this.lastReaction);
		this.react(pool[Math.floor(Math.random() * pool.length)]);
	}

	/** Play one reaction (a click picks one at random; checks pick one by name). */
	react(reaction: Reaction) {
		if (this.state === "trip" || this.state === "bed") this.reactLater = reaction; // played once it is there
		if (["held", "drop", "sleep", "trip", "bed", "away"].includes(this.state)) return; // in the hand or in the air (holding the press catches it), asleep (the click wakes it), or busy climbing or with the bed
		this.reaction = this.lastReaction = reaction;
		if (reaction === "wave" || reaction === "nod") this.targetYaw = 0; // greet the viewer face to face; the rest keep the facing
		this.setState("react");
	}

	/** Whether the action wheel or the tray menu can ask for this now. */
	can(action: Action) {
		return !this.settings.reduceMotion || (action !== "jump" && action !== "fish");
	}

	/** Do what the action wheel or the tray menu asks: at once, or once it is awake, put down, landed, steady and there. */
	ask(action: Action) {
		if (!this.can(action)) return;
		const later = ["sleep", "held", "drop", "land", "hurt", "trip", "bed", "away"].includes(this.state), fishing = this.state === "fish";
		this.asked = later || action === "sleep" ? action : null;
		this.noteInput(); // wakes it, unless asked to sleep
		if (later) return;
		switch (action) {
			case "sleep":
				if (this.state !== "idle") this.setState("idle"); // there it lies down
				break;
			case "eat":
				if (this.state !== "eat") this.setState("eat");
				break;
			case "fish":
				if (fishing) break;
				if (this.state !== "idle") this.setState("idle");
				this.oneFish = true;
				this.resetWander();
				this.onWantIcons();
				break;
			default:
				if (fishing && action === "wave") this.waveSeated();
				else this.react(action);
		}
	}

	/** Fishing, wave without getting up; asked again while waving, nothing changes. */
	private waveSeated() {
		if (this.fishWave < 0) this.fishWave = 0;
	}

	/** While the action wheel is open the character stops walking and, standing, faces the viewer (see update). */
	attend(on: boolean) {
		this.attending = on;
		if (on && (this.state === "walk" || this.state === "turn")) this.setState("idle");
	}

	get currentReaction(): Reaction | null {
		return this.state === "react" ? this.reaction : null;
	}

	/** Pick the character up by the point (x, y) in CSS px; it then hangs from the cursor. */
	pickUp(x: number, y: number) {
		if (this.leaving || this.state === "away") return;
		this.asked = null;
		this.ledge = null;
		this.noteInput();
		if (this.state === "trip") this.pos.y -= this.lift * PX * Math.cos(TILT); // off the ladder, or out of a jump
		const grabH = (this.pos.y - y) / PX; // height of the grab point above the feet (the tilt is small)
		this.pivotH = clamp(grabH, HANG_MIN, HANG_MAX);
		this.grabOff = { x: x - this.pos.x, y: (this.pivotH - grabH) * PX };
		this.hold = { x, y };
		if (this.state === "drop") {
			// Caught in the air or on the ground: the swing starts from the tumble's tilt.
			this.euler.setFromQuaternion(this.spinQ);
			this.pitch = this.euler.x;
			this.theta = this.euler.z;
		} else this.lift = 0;
		this.thetaV = 0;
		this.lastX = this.pos.x;
		this.lastY = this.pos.y;
		this.vx = this.vy = 0;
		for (const limb of this.limbs) {
			limb.psi = this.theta + limb.side * (limb.arm ? 0.5 : 0.05);
			limb.v = 0;
		}
		this.headPsi = this.theta;
		this.headV = 0;
		this.gv = { x: 0, y: 0 }; // caught in the air
		this.spinW.set(0, 0, 0);
		this.grounded = false;
		this.thrown = false;
		this.targetYaw = 0;
		this.setState("held");
	}

	holdAt(x: number, y: number) {
		this.hold = { x, y };
	}

	/** The page moved to another screen while it was held: the same spot on screen is now (dx, dy) CSS px from where it was. */
	shift(dx: number, dy: number) {
		for (const p of [this.pos, this.target, this.hold]) {
			p.x += dx;
			p.y += dy;
		}
		this.lastX += dx; // the swing must not feel the jump
		this.lastY += dy;
		this.toes.x += dx; // flown on to another screen, it gets up there
		this.toes.to += dx;
		this.ledge = null;
		this.place();
	}

	/** Let go with the hand moving at (vx, vy) CSS px/s: a slow release falls onto the shadow, a fast one throws. */
	drop(vx = 0, vy = 0) {
		if (this.state !== "held") return;
		this.liftV = 0;
		this.gv = { x: 0, y: 0 };
		this.spinW.set(0, 0, 0);
		this.hurtPending = false;
		this.grounded = false;
		this.spinQ.setFromEuler(this.euler.set(this.pitch, 0, this.theta));
		const speed = Math.hypot(vx, vy);
		this.releaseSpeed = speed;
		this.thrown = this.hard = speed >= THROW_MIN && !this.settings.reduceMotion;
		if (this.thrown) {
			const k = Math.min(speed, THROW_MAX) / speed;
			const tx = vx * k, ty = vy * k, s = speed * k;
			this.hitV = { x: tx, y: ty };
			this.hitLift = Math.sqrt(Math.min(speed * 0.05, 100) ** 2 + 2 * GRAVITY * Math.max(0, this.lift));
			// Spin around the middle of the body: move the pivot there without moving the body.
			this.offset.set(0, BODY_MID - this.pivotH, 0).applyQuaternion(this.spinQ);
			this.pos.x += this.offset.x * PX;
			this.lift += this.pivotH + this.offset.y - BODY_MID;
			this.pivotH = BODY_MID;
			this.place();
			// Thrown up, it flies up and comes down near where it was; the rest of the speed carries it along the ground.
			this.gv = { x: tx, y: ty < 0 ? ty * 0.25 : ty * 0.6 };
			const top = (this.pos.y - 8) / (PX * Math.cos(TILT)) - 24 - this.pivotH; // the highest lift that keeps the head on screen
			const room = Math.min(TOSS_HEIGHT, top) - this.lift;
			this.liftV = -Math.min((0.3 * s + 0.9 * Math.max(0, -ty)) / PX, Math.sqrt(2 * GRAVITY * Math.max(0, room)));
			// Thrown sideways it cartwheels, up or down it flips; the swing it had goes on.
			const spin = clamp(s / 180, 5, 14);
			this.spinW.set((ty / s) * spin, 0, (-tx / s) * spin + this.thetaV);
		} else this.ledge = ledgeAt(this.ledges, this.pos.x, this.pos.y);
		if (this.ledge) {
			// Onto a window's edge: the same height on screen, but measured from the edge. From below it, hop up.
			const { y, left, right } = this.ledge;
			this.lift += (y - this.pos.y) / (PX * Math.cos(TILT));
			this.pos.x = clamp(this.pos.x, left, right);
			this.pos.y = y;
			this.target = { ...this.pos };
			this.place();
			if (this.lift < 0) this.liftV = -Math.sqrt(2 * GRAVITY * (HOP_OVER - this.lift));
		}
		this.setState("drop");
	}

	/** Health in half hearts (1 to 20). */
	get health() {
		return this.hp;
	}

	/** The hearts stay on screen for a few seconds after a hit or a change. */
	get heartsShown() {
		return this.clock < this.heartsUntil;
	}

	get isFlashing() {
		return this.flashUntil > 0;
	}

	get holdingFood() {
		return this.food.mesh.visible;
	}

	/** Walk to (x, y), then do `then` there (idle by default). */
	walkTo(x: number, y: number, then: State | null = null) {
		this.trip = this.comeIn = null;
		const { left, top, right, bottom } = this.bounds;
		this.target = { x: clamp(x, left, right), y: clamp(y, top, bottom) };
		if (Math.hypot(this.target.x - this.pos.x, this.target.y - this.pos.y) < 2) return;
		this.faceToward(this.target.x, this.target.y); // once: the walk keeps this facing
		this.setState(Math.abs(wrapAngle(this.targetYaw - this.yaw)) > TURN_FIRST ? "turn" : "walk");
		this.arrival = then;
	}

	/** The fishing phase, for checks; null when not fishing. */
	get fishingPhase(): FishPhase | null {
		return this.state === "fish" ? this.fishPhase : null;
	}

	/**
	 * Walk to the nearest free spot found and fish there, with the pond kept off these desktop icons
	 * ([x, y, w, h] in CSS px) and out from behind app windows; behind them only when asked. Unknown icons (null),
	 * or no free spot: stay.
	 */
	private goFishing(icons: number[][] | null) {
		if (this.settings.reduceMotion || (this.settings.wander === "off" && !this.oneFish)) return;
		const near = icons && !this.ledge ? this.nearestRoom(FISH_SPACE, icons) : {};
		const spot = near.seen ?? (this.oneFish ? near.hidden : undefined);
		if (!spot) {
			if (this.oneFish) this.onNoSpot();
			this.oneFish = false;
		} else if (spot.d < 2) this.setState("fish");
		else this.walkTo(spot.x, spot.y, "fish");
	}

	/** Where the desktop icons are ([x, y, w, h] in CSS px; null: unknown), for what asked for them. */
	gotIcons(icons: number[][] | null) {
		if (this.state !== "idle") return;
		if (this.bedPlan === "asking") this.goToBed(icons);
		else this.goFishing(icons);
	}

	/** The nearest places with room for this space around the feet, clear of these desktop icons: one in sight, and one behind app windows. */
	private nearestRoom(space: Area, icons: number[][]) {
		const { left, top, right, bottom } = this.area;
		const near: Partial<Record<"seen" | "hidden", { x: number; y: number; d: number }>> = {};
		const look = (x: number, y: number) => {
			const d = Math.hypot(x - this.pos.x, y - this.pos.y), fits = this.fits(space, x, y, icons);
			if (fits && d < (near[fits]?.d ?? Infinity)) near[fits] = { x, y, d };
		};
		// Where it stands, then all over the screen: windows can leave only a little of it in sight.
		look(this.pos.x, this.pos.y);
		for (let y = top; y <= bottom; y += SPOT_GRID) for (let x = left; x <= right; x += SPOT_GRID) look(x, y);
		return near;
	}

	/** Asked to sleep, or nobody at the PC for long. */
	private get wantsSleep() {
		return this.asked === "sleep" || performance.now() - this.lastInput > SLEEP_AFTER_MS;
	}

	/** Time to sleep: in a bed where there is room for one, else on the ground. */
	private goToSleep() {
		if (this.bedPlan === "none") {
			this.bedPlan = "asking";
			this.askedAt = this.clock;
			if (this.ledge) this.goToBed([]); // up there no icons are in the way
			else this.onWantIcons();
		} else if (this.bedPlan === "asking" && this.clock - this.askedAt > ICONS_WAIT) this.bedPlan = "floor";
		if (this.bedPlan === "floor") this.lieDown();
	}

	/**
	 * Walk to the nearest place for a bed, the pillow on the side with room, and lay it there: on the desktop in sight and off the
	 * icons (null: unknown), on a window along its edge. With reduce motion, or told not to wander, only right where it stands.
	 */
	private goToBed(icons: number[][] | null) {
		const way = Math.sin(this.yaw) < 0 ? -1 : 1; // as it faces now, if there is a choice
		const spots = [way, -way].flatMap((pillow) => {
			const space = pillow > 0 ? BED_SPACE : { ...BED_SPACE, left: -BED_SPACE.right, right: -BED_SPACE.left };
			if (this.ledge) {
				const x = clamp(this.pos.x, this.ledge.left - EDGE - space.left, this.ledge.right + EDGE - space.right);
				return [{ x, y: this.pos.y, d: Math.abs(x - this.pos.x), seen: true, pillow }];
			}
			const near = icons ? this.nearestRoom(space, icons) : {};
			return (["seen", "hidden"] as const).flatMap((k) => (near[k] ? [{ ...near[k], seen: k === "seen", pillow }] : []));
		});
		const spot = spots.sort((a, b) => Number(b.seen) - Number(a.seen) || a.d - b.d)[0];
		const stay = this.settings.reduceMotion || (this.settings.wander === "off" && this.asked !== "sleep");
		if (!spot || (stay && spot.d >= 2)) {
			this.bedPlan = "floor";
			return;
		}
		this.bedWay = spot.pillow;
		if (spot.d < 2) this.setState("bed");
		else this.walkTo(spot.x, spot.y, "bed");
	}

	private nextBedPhase(phase: BedPhase) {
		this.blend();
		this.player.resetJoints();
		this.bedPhase = phase;
		this.phaseTime = 0;
		this.targetYaw = phase === "front" ? 0 : -this.bedWay * BED_TURN;
	}

	/** Lay the bed, then turn to the viewer with the bed behind, ready to sit down on it; awake again, take it away. */
	private makeBed(dt: number) {
		const calm = this.settings.reduceMotion, packing = this.bedPhase === "pack";
		if (this.bedPhase === "front") {
			if (!this.wantsSleep) this.nextBedPhase("pack");
			else if (Math.abs(wrapAngle(this.targetYaw - this.yaw)) < 0.01 && !this.steps.stepping && this.blendLength < 0) this.setState("sleep"); // feet still
			return;
		}
		if (this.bedPhase === "open") {
			this.phaseTime += dt;
			const [arm, open] = keyed(OPEN_KEYS, calm ? Infinity : this.phaseTime, 1, []);
			this.player.skin.rightArm.rotation.x = arm;
			this.player.skin.head.rotation.x = 0.35 * (1 - open);
			this.bed.cover(open, open);
			if (calm || this.phaseTime >= OPEN_KEYS[OPEN_KEYS.length - 1][0]) this.nextBedPhase(this.wantsSleep ? "front" : "pack");
			return;
		}
		if (!packing && !this.bed.out && !this.wantsSleep) return this.setState("idle");
		if (!calm && Math.abs(wrapAngle(this.targetYaw - this.yaw)) >= 0.01) return; // turned to it first
		this.phaseTime += dt;
		const lay = laying(this.phaseTime, 1), s = this.player.skin;
		if (!calm) {
			s.rightArm.rotation.x = lay.arm;
			s.head.rotation.x = 0.35 * smooth(Math.min(1, this.phaseTime / LAY_READY));
		}
		if ((calm || lay.done) && this.bed.out === packing) {
			if (packing) this.bed.stow(calm);
			else this.bed.lay(this.pos.x / PX, -this.pos.y / PX, TILT, this.bedWay > 0);
			if (!calm) this.springs.jolt();
		}
		if (!calm && this.phaseTime < 2 * LAY_READY + LAY_SWING) return;
		if (packing) this.setState("idle");
		else this.nextBedPhase(this.wantsSleep ? "open" : "pack");
	}

	/** Lie down on the ground to sleep, across the screen: turn side-on first, the head (which goes behind) toward the side with room. */
	private lieDown() {
		const { left, right } = this.bounds, room = this.ledge ? LIE_ROOM.ledge : LIE_ROOM.desktop;
		this.targetYaw = this.pos.x - left < room ? -Math.PI / 2 : right - this.pos.x < room || Math.sin(this.yaw) >= 0 ? Math.PI / 2 : -Math.PI / 2;
		this.headTarget = this.lookPitch = this.weightTarget = 0;
		if (Math.abs(wrapAngle(this.targetYaw - this.yaw)) < 0.01 && !this.steps.stepping && this.blendLength < 0) this.setState("sleep"); // feet still
	}

	resetWander() {
		const { wander } = this.settings;
		this.wanderTimer = wander === "off" ? Infinity : between(...WANDER_RANGE[wander]);
	}

	get isControlled() {
		return this.controlled;
	}

	get hasNameTag() {
		return this.nameTag !== null;
	}

	/** Control mode on or off. While on, the character neither wanders nor sleeps. */
	setControl(on: boolean) {
		this.controlled = on;
		this.keys.clear();
		this.run = false;
		this.noteInput();
		this.resetWander();
	}

	/** A key from the host while in control mode: up, down, left, right, run or jump. */
	setKey(key: string, down: boolean) {
		if (!this.controlled) return;
		this.noteInput();
		if (key === "run") this.run = down;
		else if (key === "jump") {
			if (down) this.jump();
		} else if (down) this.keys.add(key);
		else this.keys.delete(key);
	}

	/** Walk to a clicked point, unless the character is in someone's hand. */
	goTo(x: number, y: number) {
		if (["held", "drop", "trip", "away"].includes(this.state)) return;
		this.noteInput();
		if (this.state !== "sleep") this.walkTo(x, y); // asleep, the click only wakes it
	}

	private jump() {
		if (["held", "drop", "sleep", "trip", "bed", "away"].includes(this.state) || this.hopTime >= 0) return; // waking, it gets up first
		if (this.settings.reduceMotion) {
			this.reaction = "wave";
			this.setState("react");
		} else {
			this.hopTime = 0;
			this.springs.vary();
		}
	}

	/** The arms and head through a jump on its own feet, this far through the air (0 to 1; less, crouched before it). */
	private swingJump(air: number) {
		if (air < 0) this.springs.windingUp();
		else if (air < 1) this.springs.leaping(1 - 2 * air);
		else if (this.jumping) this.springs.landed(0.5);
		this.jumping = air < 1;
	}

	/** The direction of the held keys on screen, length 1, or null. */
	private steerDirection() {
		if (!this.controlled) return null;
		const k = this.keys;
		const x = (k.has("right") ? 1 : 0) - (k.has("left") ? 1 : 0);
		const y = (k.has("down") ? 1 : 0) - (k.has("up") ? 1 : 0);
		if (!x && !y) return null;
		const len = Math.hypot(x, y);
		return { x: x / len, y: y / len };
	}

	update(dt: number) {
		this.restorePose();
		this.bodyRise = 0;
		this.clock += dt;
		this.stateTime += dt;
		this.rideSpeed *= Math.exp(-dt / RIDE_TIME);
		this.rideWay.multiplyScalar(Math.exp(-dt / RIDE_TIME));
		if (this.rideSpeed > 10 && ARMS_FREE.includes(this.state)) {
			const { x, y } = this.rideWay;
			this.springs.riding((x * Math.cos(this.yaw)) / RIDE_MAX, (x * Math.sin(this.yaw)) / RIDE_MAX, y / RIDE_MAX);
		}
		const steer = this.steerDirection();
		if (steer && HANDS_FREE.includes(this.state)) this.steerStep(steer, dt); // asleep, the keys wake it first
		else switch (this.state) {
			case "idle":
				if (this.asked && !this.attending) {
					const action = this.asked;
					if (action === "sleep") this.goToSleep();
					else if (this.blendLength < 0) { // settled: straight out of a landing, the legs would jump
						this.asked = null;
						this.ask(action);
					}
					break;
				}
				if (this.reactLater && !this.attending) {
					const reaction = this.reactLater;
					this.reactLater = null;
					this.react(reaction);
					break;
				}
				if (this.comeIn && !this.attending) {
					if (this.comeIn.wave && this.stateTime > 0.5) {
						this.comeIn.wave = false;
						this.react("wave");
					} else if (this.stateTime > this.comeIn.after) this.walkTo(this.comeIn.x, this.comeIn.y);
					break;
				}
				if (this.hp < MAX_HP && this.stateTime > 1) {
					this.setState("eat"); // still hurt, for example after eating was cut short
					break;
				}
				if (this.attending) {
					this.targetYaw = this.headTarget = this.lookPitch = 0;
					break;
				}
				if (this.controlled) break;
				if (this.wantsSleep) {
					this.goToSleep();
					break;
				}
				this.wanderTimer -= dt;
				if (this.wanderTimer <= 0 && !this.settings.reduceMotion) {
					if (!this.ledge && this.clock >= this.nextFishAt && Math.random() < FISH_CHANCE) {
						this.resetWander();
						this.onWantIcons();
					} else this.wanderSomewhere();
				}
				break;
			case "turn":
				if (Math.abs(wrapAngle(this.targetYaw - this.yaw)) < 0.01) this.setState("walk"); // facing the way: now walk
				break;
			case "walk":
				if (this.steering) {
					this.steering = false; // the keys were let go
					this.setState("idle");
				} else this.stepToTarget(dt);
				break;
			case "react":
				if (this.reacting.done) this.setState("idle");
				else if (this.reaction === "jump") this.swingJump(this.reacting.air);
				break;
			case "held":
				this.followHold(dt);
				this.dangle(dt);
				break;
			case "drop":
				this.fall(dt);
				break;
			case "land":
				this.catchItself(dt);
				break;
			case "hurt":
				this.hurting();
				break;
			case "eat":
				this.eat(dt);
				break;
			case "fish":
				this.fish(dt);
				break;
			case "trip":
				this.makeTrip(dt);
				break;
			case "bed":
				this.makeBed(dt);
				break;
			case "sleep":
				if (this.asked === "sleep" && this.sleeping.slept >= NAP_SECONDS) {
					this.asked = null; // the nap is over; with nobody at the PC it sleeps on
					if (performance.now() - this.lastInput < SLEEP_AFTER_MS) this.sleeping.wake();
				}
				this.sleeping.update(dt, this.settings.reduceMotion);
				if (this.sleeping.inBed) this.faceAt(this.sleeping.yaw);
				if (this.sleeping.done) this.setState(this.sleeping.inBed ? "bed" : "idle");
				break;
		}
		this.crumbs.update(dt);
		if (this.foodAway >= 0) {
			this.foodAway += dt;
			const k = 1 - this.foodAway / FOOD_AWAY_SECONDS;
			this.food.mesh.scale.setScalar(Math.min(this.food.mesh.scale.x, Math.max(0, k)));
			if (k <= 0) {
				this.food.mesh.visible = false;
				this.foodAway = -1;
			}
		}
		this.gear.update(dt);
		this.ladder.update(dt);
		this.bed.update(dt);
		if (this.state === "bed" || this.state === "sleep") this.bed.follow(this.pos.x / PX, -this.pos.y / PX);
		if (this.flashUntil && this.clock >= this.flashUntil) {
			this.flashUntil = 0;
			this.tint(false);
		}

		if (this.hopTime >= 0) {
			this.hopTime += dt;
			const t = Math.min(this.hopTime / 0.5, 1);
			this.bodyRise += 9 * Math.sin(Math.PI * t);
			if (ARMS_FREE.includes(this.state)) this.swingJump(t);
			if (t >= 1) this.hopTime = -1;
		}

		this.turnBody(dt);
		this.root.rotation.y = this.yaw;
		this.placeFeet(dt);
		if (HANDS_FREE.includes(this.state)) this.anim.update(this.player, dt);
		if (this.state === "react") this.bodyRise += this.reacting.lift;
		if (this.state !== "sleep") this.body.position.y = this.footY + this.bodyRise; // asleep, Sleeping places the body
		this.swing.position.y = this.lift + this.pivotH;
		this.hang.position.y = -this.pivotH;
		if (this.state === "drop") this.swing.quaternion.copy(this.spinQ);
		else this.swing.rotation.set(this.pitch, 0, this.theta);
		if (this.state !== "held") this.twist *= Math.exp(-8 * dt);
		this.hang.rotation.y = this.twist;

		if (this.state === "idle") {
			if (!this.attending) this.lookAround(dt);
			this.shiftWeight(dt);
		}
		if (this.state === "sleep") this.sleeping.pose(this.player, this.body, this.footY, this.settings.reduceMotion);
		if (this.settings.reduceMotion) {
			if (this.springs.swung) this.blend(); // just switched on: out of the swing without a jerk
			this.springs.reset();
		} else this.springs.put(this.player.skin, dt);
		this.showPose(dt);
		if (this.state === "sleep") {
			if (this.sleeping.inBed) this.sleeping.cover(this.bed); // where the breath is now
			// The blend from how the feet stood can leave a leg behind the hips coming down: lift them so no foot goes underground.
			this.root.updateMatrixWorld();
			const toRoot = this.toRoot.copy(this.root.matrixWorld).invert();
			const low = Math.min(this.lowest(this.player.skin.rightLeg, toRoot), this.lowest(this.player.skin.leftLeg, toRoot));
			if (low < 0) this.body.position.y -= low;
			this.sleeping.placeZs(this.root, this.player.skin.head, this.settings.reduceMotion);
		}
		// Thrown or jumping, the shadow shrinks with the height drawn but stays visible; lying or tumbling flat, it stretches along the body.
		const up = this.rot.makeRotationFromQuaternion(this.turnQ.multiplyQuaternions(this.swing.quaternion, this.player.quaternion)).elements;
		const shade = clamp(1 - (0.35 * (this.lift + Math.max(0, this.body.position.y - this.footY))) / LIFT, 0.3, 1);
		this.shadow.visible = this.state !== "trip" || this.tripPhase !== "hop"; // nothing under it there
		const ground = this.state === "sleep" ? 1 - this.sleeping.onBed : 1; // on the bed, the bed's own shadow takes over
		this.shadow.scale.set(ground * shade * (1 + 1.4 * Math.abs(up[4])), ground * shade * (1 + 1.4 * Math.abs(up[6])), 1);
	}

	/** Undo what showPose drew, so the state logic works on its own pose. */
	private restorePose() {
		if (!this.rawSaved) return;
		this.raw.write();
		this.springs.takeOff(this.player.skin);
		this.springs.rest(); // the state aims them again if it wants
		this.rawSaved = false;
	}

	/** Draw the state's pose, blended from the previous state's for a moment after a change. */
	private showPose(dt: number) {
		this.raw.read();
		this.rawSaved = true;
		if (this.blendLength === 0) this.blendLength = clamp(this.from.maxAngle(this.raw) / BLEND_SPEED, BLEND_MIN, BLEND_MAX);
		if (this.blendLength > 0) {
			this.blendTime += dt;
			this.from.advance(this.carryTurn, this.carryMove, dt);
			const slow = Math.pow(0.5, dt / CARRY_HALF_LIFE);
			for (const v of this.carryTurn) v.multiplyScalar(slow);
			for (const v of this.carryMove) v.multiplyScalar(slow);
			const t = Math.min(this.blendTime / this.blendLength, 1);
			this.from.mix(this.raw, smooth(t));
			if (this.legsOnFeet && this.feetKept) {
				// Planted feet carry on from state to state: a blended leg would drag its foot. Feet just put down (after a
				// fall, say) have nothing to carry on: those legs blend with the rest.
				this.raw.writePart(this.player.skin.rightLeg);
				this.raw.writePart(this.player.skin.leftLeg);
			}
			if (t >= 1) this.blendLength = -1;
		}
		this.before.copy(this.shown);
		this.beforeDt = dt;
		this.shown.read(); // a later blend starts here; follow() goes on top and fades by itself
		// Looking around (and, fishing, at the blocks, the viewer and the bobber) also goes on top, so a change of state never
		// jumps it; in other states the head turns back.
		const looking = this.state === "idle" || this.state === "fish", rate = this.state === "fish" ? FISH_LOOK_RATE : LOOK_RATE;
		this.player.skin.head.rotation.y += this.headYaw.follow(looking ? this.headTarget : 0, rate, dt);
		this.player.skin.head.rotation.x += this.headPitch.follow(looking ? this.lookPitch : 0, rate, dt);
		this.breathing.apply(this.player, this.breathWant(), !this.settings.reduceMotion, dt);
		this.body.position.x += this.weight.x; // the legs already lean that way (placeFeet)
		if (!this.settings.reduceMotion) this.follow(dt);
	}

	/** Drawn on top of the state's pose: the head leads turns, the hips drop with each step, and dips toward the sneak pose. */
	private follow(dt: number) {
		const s = this.player.skin;
		const standing = this.onFeet;
		const lead = standing ? clamp(wrapAngle(this.targetYaw - this.yaw) * 0.8, -0.6, 0.6) : 0;
		s.head.rotation.y += this.headLead.follow(lead, HEAD_LEAD_RATE, dt);
		// Standing, rigid legs lift the feet as they spread; most of that comes off the hips instead, but no more than the legs
		// as drawn lift them (swinging back under the hips after a fall, they are straighter than the feet put them).
		if (standing) this.hipDrop = HIP_DROP * Math.min(this.steps.drop, legsDrop([s.rightLeg, s.leftLeg]));
		else this.hipDrop *= Math.exp(-15 * dt);
		this.body.position.y -= this.hipDrop;
		if (this.dipTime >= 0) {
			this.dipTime += dt;
			const t = this.dipTime / this.dipLength;
			if (t >= 1) this.dipTime = -1;
			else sneak(s, this.dipDepth * Math.sin(Math.PI * t));
		}
	}

	/** A dip toward the sneak pose and back, depth 0 to 1, over `length` seconds. */
	private startDip(depth: number, length = 0.3) {
		if (this.settings.reduceMotion) return;
		this.dipTime = 0;
		this.dipDepth = depth;
		this.dipLength = length;
	}

	/** On-screen boxes of the head, body, arms and legs in CSS px: [x, y, w, h] each. Call after rendering. */
	screenRects(camera: Camera, width: number, height: number): [number, number, number, number][] {
		const s = this.player.skin;
		return [s.head, s.body, s.rightArm, s.leftArm, s.rightLeg, s.leftLeg].map((part) => {
			// The outer layer holds the inner one; the part itself also holds hidden extras such as ears.
			this.box.setFromObject(part.outerLayer);
			let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
			const { min, max } = this.box;
			for (let i = 0; i < 8; i++) {
				this.corner.set(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z).project(camera);
				const sx = ((this.corner.x + 1) / 2) * width, sy = ((1 - this.corner.y) / 2) * height;
				x0 = Math.min(x0, sx);
				y0 = Math.min(y0, sy);
				x1 = Math.max(x1, sx);
				y1 = Math.max(y1, sy);
			}
			return [x0, y0, x1 - x0, y1 - y0];
		});
	}

	private place() {
		this.root.position.set(this.pos.x / PX, -this.pos.y / PX, 0);
	}

	/** From the next frame, blend from the pose drawn last, still moving as it was (not with reduce motion), to the one the state sets. */
	private blend() {
		this.from.copy(this.shown);
		const carry = this.settings.reduceMotion ? 0 : 1;
		this.shown.velocity(this.before, this.beforeDt, this.carryTurn, this.carryMove, CARRY_TURN_MAX * carry, CARRY_MOVE_MAX * carry);
		this.feetKept = this.feetReady && (this.blendLength < 0 || this.feetKept); // legs still on their way to the feet go on blending
		this.blendTime = this.blendLength = 0;
	}

	private setState(next: State) {
		// Standing still with nothing left to blend, a reaction starts from the very pose drawn: a blend would only hold back its first moves.
		const settled = this.blendLength < 0 && (this.state === "idle" || this.state === "turn");
		this.restorePose();
		this.blend();
		const prev = this.state;
		if (prev === "drop" && next !== "held") {
			// The fall is over, however it ended: upright on the ground.
			this.theta = this.thetaV = this.pitch = this.lift = 0;
			this.pivotH = BODY_MID;
			this.spinQ.identity();
			this.grounded = false;
		}
		this.state = next;
		this.stateTime = 0;
		if (next === "drop") {
			this.springs.vary();
			this.landKind = null;
		}
		if (next === "trip") this.springs.vary();
		if (next === "held") this.springs.reset(); // the swing has limbs of its own
		if (prev === "land") this.landing = null;
		if (prev === "hurt" && next !== "held") {
			this.theta = 0; // a sway ends upright (caught, the swing goes on from it)
			this.pivotH = BODY_MID;
		}
		if (next === "hurt") {
			const kinds = (["stagger", "dizzy", "winded"] as const).filter((k) => k !== this.hurtKind);
			const kind = this.settings.reduceMotion ? "stagger" : kinds[Math.floor(Math.random() * kinds.length)], [least, most] = HURT_TIME[kind];
			this.hurtKind = kind;
			this.hurtFor = between(least, most);
			this.hurtSway = between(0, 2 * Math.PI);
			this.springs.vary();
			this.springs.flinch();
			if (this.hurtKind === "dizzy") this.pivotH = 0; // it sways around its feet
			if (this.hurtKind === "winded") this.startDip(between(0.8, 1), this.hurtFor);
		}
		const anim = next === "walk" ? this.walk : next === "react" ? this.reacting : this.idle;
		if (anim !== this.anim || next === "react" || next === "held" || prev === "drop" || prev === "sleep") {
			this.player.resetJoints();
			this.player.skin.head.position.set(0, 0, 0); // lying, it was moved toward the face; resetJoints only puts its height back
			this.player.position.set(0, 0, 0);
			this.player.rotation.set(0, 0, 0);
			this.body.position.x = this.body.position.z = 0; // off the bed
			anim.progress = 0;
			this.anim = anim;
		}
		if (next === "react") {
			this.reacting.begin(this.reaction);
			if (this.reaction === "jump") this.springs.vary();
			if (settled) this.blendLength = -1;
		}
		if (next !== "held") this.pitch = 0; // a caught tumble keeps its lean and swings out of it
		if (prev === "eat") {
			// Done, or cut short: then the food shrinks away in the hand and the crumbs in the air fall on (not with reduce motion).
			if (this.settings.reduceMotion || this.food.mesh.scale.x <= 0) {
				this.food.mesh.visible = false;
				this.crumbs.clear();
			} else this.foodAway = 0;
			this.player.resetJoints();
		}
		if (next === "eat") {
			this.food.mesh.visible = false; // one still shrinking away
			this.foodAway = -1;
			this.food = this.foods[Math.floor(Math.random() * this.foods.length)];
			this.food.mesh.scale.setScalar(0);
			this.food.mesh.visible = true;
			this.eatPhase = "out";
			this.phaseTime = this.healTimer = this.biteTime = 0;
			this.nextBite(this.settings.reduceMotion);
			this.targetYaw = 0; // eat facing the viewer
		}
		if (next !== "walk" && next !== "turn") this.arrival = null;
		if (next !== "walk" && next !== "turn") this.hurry = 1;
		if (next === "held" || next === "drop" || next === "away") this.comeIn = null;
		if (next !== "walk" && next !== "turn" && next !== "trip") this.trip = null;
		if (prev === "trip" && next !== "trip") {
			this.ladder.stow(this.settings.reduceMotion);
			this.player.resetJoints();
			this.stops = [];
			if (next !== "drop") this.lift = 0;
		}
		if (next !== "walk" && next !== "turn" && next !== "fish") this.oneFish = false;
		if (next === "walk") {
			this.stopTime = -1;
			this.aimSteps(); // the feet may step this very frame: not toward where the last walk went
		}
		if (prev === "fish" && next !== "fish") {
			// Done, or cut short: what is still out shrinks away where it is (at once with reduce motion).
			this.gear.stow(this.settings.reduceMotion);
			this.player.resetJoints();
			this.nextFishAt = this.clock + FISH_COOLDOWN;
		}
		if (next === "fish") {
			this.fishPhase = "build";
			this.phaseTime = this.catches = 0;
			this.catchGoal = this.oneFish ? 1 : 2 + Math.floor(Math.random() * 3);
			this.fishWave = -1;
			this.nibbles = [];
			this.headTarget = this.lookPitch = 0;
			this.targetYaw = 0; // fish facing the viewer, the pond in front
			this.gear.placePond(this.pos.x / PX, -this.pos.y / PX, TILT);
		}
		if (next === "sleep") this.sleeping.begin(this.bed.out ? -this.bedWay : -Math.sign(Math.sin(this.yaw)) || 1, this.bed.out);
		else this.sleeping.hide();
		if (next !== "idle") this.bedPlan = "none";
		if (prev === "bed") this.player.resetJoints();
		if (next === "bed") this.nextBedPhase(prev === "sleep" ? "pack" : "lay");
		else if (next !== "sleep") this.bed.stow(this.settings.reduceMotion); // left as it is, it shrinks away
		if (next === "idle") {
			this.resetWander();
			this.headTarget = this.lookPitch = this.weightTarget = 0;
			this.arrivalLook = prev === "walk";
			this.lookTimer = this.arrivalLook ? between(0.3, 0.7) : between(LOOK_AFTER, LOOK_AFTER + 2);
			this.weightTimer = between(...WEIGHT_EVERY);
		}
		this.onStateChange(next);
	}

	/** Turn toward targetYaw, easing in and out; a new target starts a new turn from where the body is, at the speed it was turning. */
	private turnBody(dt: number) {
		if (Math.abs(wrapAngle(this.targetYaw - this.turnTo)) > 0.01) {
			this.turnFrom = this.yaw;
			this.turnTo = this.yaw + wrapAngle(this.targetYaw - this.yaw);
			this.turnTime = 0;
			this.turnLength = clamp(Math.abs(this.turnTo - this.turnFrom) / TURN_SPEED, TURN_MIN, TURN_MAX);
			this.turnStart = this.turnRate;
		}
		this.turnTime = Math.min(this.turnTime + dt, this.turnLength);
		const t = this.turnLength > 0 ? this.turnTime / this.turnLength : 1;
		const was = this.yaw;
		// Hermite: from turnFrom at turnStart to turnTo at rest.
		this.yaw = this.turnFrom + (this.turnTo - this.turnFrom) * smooth(t) + this.turnStart * this.turnLength * t * (1 - t) ** 2;
		this.turnRate = (this.yaw - was) / dt;
	}

	/** Standing or walking, the feet stay where they are on the ground and step; the legs point at them. */
	private placeFeet(dt: number) {
		const shift = this.weight.follow(this.state === "idle" && !this.settings.reduceMotion ? this.weightTarget : 0, WEIGHT_RATE, dt);
		this.legsOnFeet = this.feetReady && this.onFeet;
		if (!this.onFeet) {
			this.feetReady = false;
			return;
		}
		const body = this.ground.set(this.pos.x / PX, this.pos.y / (PX * DEPTH));
		if (!this.feetReady) {
			this.steps.stand(body, this.yaw);
			this.feetReady = true;
		}
		this.steps.update(dt, body, this.yaw, this.state === "walk" || this.landing?.stepping ? this.walking : null);
		// The hips over one foot (see shiftWeight): the feet stay, the legs lean.
		const hips = this.hipSpot.set(body.x + shift * Math.cos(this.yaw), body.y - shift * Math.sin(this.yaw));
		this.steps.pose(hips, this.yaw, [this.player.skin.rightLeg, this.player.skin.leftLeg]);
		this.walk.phase = this.steps.phase;
	}

	private faceToward(x: number, y: number) {
		const dx = x - this.pos.x, dy = y - this.pos.y;
		// Screen down is toward the viewer (+z), so moving down shows the face; on the ground that way is 1 / DEPTH longer.
		if (dx * dx + dy * dy > 1) this.targetYaw = Math.atan2(dx, dy / DEPTH);
	}

	private wanderSomewhere() {
		if (Math.random() < (this.ledge ? TRIP_CHANCE.ledge : TRIP_CHANCE.desktop)) {
			// Off to another window, or back to the desktop; jumps are picked twice as often as ladders.
			const trips = this.trips().flatMap<Climb | Leap>((t) => (t.kind === "leap" ? [t, t] : t));
			if (trips.length) return this.goOn(trips[Math.floor(Math.random() * trips.length)]);
		}
		const { left, top, right, bottom } = this.bounds;
		for (let tries = 0; tries < 12; tries++) {
			// Mostly somewhere ahead (a facing of yaw walks along (sin yaw, DEPTH cos yaw) on screen); any way once that is blocked.
			const heading = tries < 8 ? this.yaw + between(-WANDER_AHEAD, WANDER_AHEAD) : Math.random() * Math.PI * 2;
			const dist = between(150, 700);
			const x = clamp(this.pos.x + Math.sin(heading) * dist, left, right);
			const y = clamp(this.pos.y + Math.cos(heading) * dist * DEPTH, top, bottom);
			if (Math.hypot(x - this.pos.x, y - this.pos.y) >= 100 && (this.ledge || !this.hiddenAt(x, y))) return this.walkTo(x, y); // not in behind app windows
		}
		this.resetWander();
	}

	private trips() {
		const trips = findTrips(this.windows, this.ledges, this.area, this.ledge, this.pos.x);
		return this.settings.climbWindows ? trips : trips.filter((t) => t.kind === "down");
	}

	/** Walk to where a trip starts, and set out from there. */
	private goOn(trip: Climb | Leap) {
		const { x, y } = tripStart(trip, this.pos.y);
		this.walkTo(x, y);
		this.trip = trip;
		if (this.state === "idle") this.setOut(); // there already
	}

	/** At the start of the planned trip: make it, unless the windows or the user changed that. */
	private setOut() {
		const planned = this.trip!;
		const trip = this.controlled ? undefined : this.trips().find((t) => sameTrip(t, planned));
		if (!trip) return this.setState("idle");
		this.trip = trip;
		this.setState("trip");
		this.nextTripPhase("turn");
		if (trip.kind === "up") {
			this.ledge = trip.ledge; // from here on it belongs in front of that window
			this.targetYaw = Math.PI;
		} else {
			const to = trip.kind === "leap" ? trip.toX : trip.x;
			this.targetYaw = to === this.pos.x ? 0 : Math.sign(to - this.pos.x) * (Math.PI / 2);
		}
	}

	private nextTripPhase(phase: TripPhase) {
		this.blend();
		this.player.resetJoints();
		this.tripPhase = phase;
		this.phaseTime = 0;
	}

	/** One frame of a trip. */
	private makeTrip(dt: number) {
		this.phaseTime += dt;
		if (this.tripPhase === "hop") return this.hopStep();
		const trip = this.trip!, s = this.player.skin, up = PX * Math.cos(TILT);
		switch (this.tripPhase) {
			case "turn":
				if (Math.abs(wrapAngle(this.targetYaw - this.yaw)) >= 0.01) break;
				if (trip.kind === "leap") {
					this.nextTripPhase("crouch");
					this.startDip(0.6, 2 * HOP.crouch);
				} else {
					this.ladder.begin(trip.x / PX, -trip.ground / PX, TILT, this.ladderBlocks(trip));
					this.nextTripPhase("lay");
				}
				break;
			case "crouch": {
				this.springs.windingUp();
				if (this.phaseTime < HOP.crouch) break;
				// Where the window is by now, if it is still near enough.
				const now = this.trips().find((t) => sameTrip(t, trip));
				if (now?.kind === "leap") this.startHop(now.toX, (now.to.y - this.pos.y) / up, now.to);
				else this.setState("idle");
				break;
			}
			case "lay": {
				if (trip.kind === "leap") break;
				const blocks = this.ladderBlocks(trip), swings = Math.min(blocks, LADDER_SWINGS);
				const lay = laying(this.phaseTime, swings), down = trip.kind === "down";
				s.rightArm.rotation.x = lay.arm;
				s.head.rotation.x = (down ? 0.35 : -0.35) * smooth(Math.min(1, this.phaseTime / LAY_READY));
				const laid = Math.round((lay.done / swings) * blocks);
				if (laid > this.ladder.laid) this.springs.jolt();
				this.ladder.lay(laid, down);
				if (this.phaseTime < 2 * LAY_READY + swings * LAY_SWING) break;
				if (down && this.ledge) {
					this.targetYaw = Math.PI;
					this.startHop(trip.x, 0, trip.ledge);
				} else if (down) this.ontoLadder(trip); // from above the screen
				else this.nextTripPhase("climb");
				break;
			}
			case "climb": {
				if (trip.kind === "leap") break;
				const top = (trip.ground - trip.ledge.y) / up, way = trip.kind === "up" ? 1 : -1;
				this.lift = clamp(this.lift + way * CLIMB_SPEED * smooth(Math.min(1, this.phaseTime / WALK_RAMP)) * dt, 0, top);
				const by = Math.sin((this.lift / CLIMB_STRIDE) * 2 * Math.PI);
				s.rightArm.rotation.x = CLIMB_ARM.at - CLIMB_ARM.by * by;
				s.leftArm.rotation.x = CLIMB_ARM.at + CLIMB_ARM.by * by;
				s.rightLeg.rotation.x = CLIMB_LEG.at + CLIMB_LEG.by * by;
				s.leftLeg.rotation.x = CLIMB_LEG.at - CLIMB_LEG.by * by;
				s.head.rotation.x = -0.25 * way;
				this.springs.climbing(by);
				if (way > 0 && this.lift >= top) {
					this.targetYaw = trip.end < trip.x ? -Math.PI / 2 : Math.PI / 2;
					this.pos.y = trip.ledge.y; // the same height, measured from the edge now
					this.lift = 0;
					this.startHop(trip.end, 0, trip.ledge);
				} else if (way < 0 && this.lift <= 0) {
					this.nextTripPhase("away");
					this.springs.landed(0.4);
					this.ladder.stow(false);
				}
				break;
			}
			case "away":
				if (this.ladder.out) break; // all of it goes before the character belongs on the desktop again: it may be over other windows
				this.ledge = null;
				this.setState("idle");
				break;
		}
	}

	/** How many blocks a ladder takes: up to the window's edge, or a little over. */
	private ladderBlocks(trip: Climb) {
		return Math.ceil((trip.ground - trip.ledge.y) / (PX * Math.cos(TILT) * BLOCK));
	}

	/** On the top of a ladder, to climb down it. */
	private ontoLadder(trip: Climb) {
		this.pos.x = trip.x;
		this.pos.y = trip.ground;
		this.lift = (trip.ground - trip.ledge.y) / (PX * Math.cos(TILT));
		this.place();
		this.nextTripPhase("climb");
	}

	/** Jump to x: on the desktop, or down onto an edge this far below (units; less than 0: up to it). */
	private startHop(x: number, below = 0, to: Ledge | null = null) {
		const top = Math.max(HOP.least, HOP.over - below); // over where it starts
		const speed = Math.sqrt(2 * GRAVITY * top);
		this.hop = { from: this.pos.x, to: x, height: below, speed, length: speed / GRAVITY + Math.sqrt((2 * (top + below)) / GRAVITY) };
		if (to) {
			this.ledge = to;
			this.pos.y = to.y;
		}
		this.springs.vary();
		this.nextTripPhase("hop");
		this.hopStep();
	}

	/** One frame of a jump; at its end, on the edge or the ladder. */
	private hopStep() {
		const { from, to, height, speed, length } = this.hop;
		const t = Math.min(this.phaseTime, length), k = t / length;
		this.pos.x = from + (to - from) * k;
		this.lift = height + speed * t - (GRAVITY / 2) * t * t;
		this.springs.leaping(1 - (GRAVITY * t) / speed, smooth(clamp((length - t - 0.12) / 0.15, 0, 1)));
		if (k >= 1) {
			this.lift = 0;
			this.springs.landed(0.6);
			const next = this.stops.shift();
			if (next !== undefined) this.startHop(next);
			else if (this.trip?.kind === "down") this.ontoLadder(this.trip);
			else {
				this.target = { ...this.pos };
				this.startDip(0.5);
				this.setState("idle");
				this.setWindows(this.windows); // the part of the edge in sight now
			}
		}
		this.place();
	}

	/**
	 * Windows hide this whole screen: off to the next one (right: dx 1, down: dy 1). Where it can be seen going (shown) it may be
	 * flung off; else it is just gone.
	 */
	leave(dx: number, dy: number, shown: boolean) {
		const falling = this.state === "drop" && !this.grounded; // off the window it stood on, say
		this.entrance = dx && shown && falling ? "flung" : this.anotherEntrance(dx, dy);
		this.asked = null;
		if (this.entrance !== "flung" || !shown || this.settings.reduceMotion) return this.goAway();
		const width = this.area.right + 40, way = (dx > 0 ? width - this.pos.x : this.pos.x) + OUT;
		const speed = Math.max(way, between(...FLING.off));
		this.leaving = true;
		this.fling(dx * speed, (GRAVITY / 2) * (way / speed) * between(1, 1.5)); // up long enough to be out before it is down
	}

	/** A way to come in, not the last one where there are others. */
	private anotherEntrance(dx: number, dy: number) {
		const ways: Entrance[] = dx ? ["flung", "walk", "peek", "hops", "fall", "ladder"] : dy > 0 ? ["walk", "fall", "ladder"] : ["walk"];
		const others = ways.filter((w) => w !== this.entrance);
		return others.length ? others[Math.floor(Math.random() * others.length)] : ways[0];
	}

	/** Gone, until it is told to enter. */
	goAway() {
		this.leaving = false;
		this.ledge = null;
		this.lift = 0;
		this.setState("away");
		this.root.visible = this.props.visible = false;
		this.onGone();
	}

	/** On the next screen, or back after the host closed the page: come in the way it was going. */
	enter(dx: number, dy: number) {
		if (this.state !== "away") this.goAway(); // the host did not wait
		this.gear.stow(true);
		this.ladder.stow(true);
		this.bed.stow(true);
		this.root.visible = this.props.visible = true;
		const { left, top, right, bottom } = this.area, width = right + 40, across = right - left;
		const spot = this.spotInSight(dx, dy, 0.1, 0.45);
		// Just out of sight, past the edge it comes in at.
		const edge = { x: dx > 0 ? -OUT : dx < 0 ? width + OUT : spot.x, y: dy > 0 ? -OUT / 4 : dy < 0 ? bottom + 2 * OUT : spot.y };
		const inside = dx ? Math.atan2(dx, 0) : dy > 0 ? 0 : Math.PI;
		this.entrance ??= this.anotherEntrance(dx, dy); // the page has just opened
		if (this.settings.reduceMotion) {
			this.arriveAt(spot.x, spot.y, 0);
			return;
		}
		switch (this.entrance) {
			case "walk":
			case "peek": {
				const peek = this.entrance === "peek";
				const to = peek ? spot : { x: spot.x, y: clamp(spot.y + (dx ? between(-150, 150) : 0), top, bottom) };
				this.arriveAt(edge.x, edge.y, Math.atan2(to.x - edge.x, (to.y - edge.y) / DEPTH));
				this.walkTo(to.x, to.y);
				if (peek) {
					this.target.x = dx > 0 ? 6 : width - 6; // half of it in sight
					this.comeIn = { ...spot, after: between(1.2, 2.5), wave: Math.random() < 0.5 };
				} else if (Math.random() < 0.4) this.hurry = HURRY;
				break;
			}
			case "hops": {
				this.arriveAt(edge.x, edge.y, inside);
				this.setState("trip");
				let x = edge.x;
				const stops: number[] = [];
				for (let n = 2 + Math.floor(Math.random() * 2); n; n--) stops.push((x += dx * between(110, 190)));
				this.startHop(stops.shift()!);
				this.stops = stops;
				break;
			}
			case "fall": {
				this.arriveAt(spot.x, spot.y, between(-1, 1));
				const on = (this.ledge = this.settings.climbWindows ? ledgeBelow(this.ledges, spot.x, 0) : null);
				if (on) this.pos.y = on.y;
				this.place();
				const tumble = !on && Math.random() < 0.6;
				this.fling(0, 0, tumble ? between(5, 12) : 0);
				this.hard = tumble;
				this.lift = this.pos.y / (PX * Math.cos(TILT));
				break;
			}
			case "ladder": {
				// Its foot where windows do not hide it, where there is such a place.
				let ground = clamp(between(320, 620), top, bottom);
				for (let tries = 0; tries < 20 && this.hiddenAt(spot.x, ground); tries++) ground = clamp(between(320, 620), top, bottom);
				this.arriveAt(spot.x, -OUT / 4, Math.PI);
				this.trip = { kind: "down", ledge: { id: 0, y: -OUT / 4, left: spot.x, right: spot.x, bottom: ground }, x: spot.x, ground, end: spot.x };
				this.setState("trip");
				this.ladder.begin(spot.x / PX, -ground / PX, TILT, this.ladderBlocks(this.trip));
				this.nextTripPhase("lay");
				break;
			}
			case "flung": {
				this.arriveAt(edge.x, spot.y, inside);
				const up = between(...FLING.up), from = between(...FLING.from);
				const time = (up + Math.sqrt(up * up + 2 * GRAVITY * from)) / GRAVITY; // till it comes down
				this.fling((dx * between(0.1, 0.35) * across) / time, up); // the bounces take it on, as far again at most
				this.lift = from;
				break;
			}
		}
		this.blendLength = -1; // nothing to blend from: it was out of sight
	}

	/** Stand here at once, facing this way. */
	private arriveAt(x: number, y: number, yaw: number) {
		this.pos.x = x;
		this.pos.y = y;
		this.target = { x, y };
		this.faceAt(yaw);
		this.setState("idle");
		this.place();
	}

	/** Face this way at once, without turning there. */
	private faceAt(yaw: number) {
		this.yaw = this.targetYaw = this.turnFrom = this.turnTo = yaw;
		this.turnTime = this.turnLength = this.turnRate = 0;
	}

	/** A place to come in to, in sight where there is one: this much of the screen from the edge it comes in at, at least and at most. */
	private spotInSight(dx: number, dy: number, near: number, far: number) {
		const { left, top, right, bottom } = this.area;
		const spot = { x: 0, y: 0 };
		for (let tries = 0; tries < 30; tries++) {
			const way = between(near, far);
			spot.x = dx > 0 ? left + way * (right - left) : dx < 0 ? right - way * (right - left) : between(left + 60, right - 60); // after a tumble it stands up this far to a side
			spot.y = dy > 0 ? top + way * (bottom - top) : dy < 0 ? bottom - way * (bottom - top) : between(top, bottom);
			if (!this.hiddenAt(spot.x, spot.y)) break;
		}
		return spot;
	}

	/** Whether app windows hide some of the character standing at (x, y), or come within this much (px) of it. */
	private hiddenAt(x: number, y: number, room = 0) {
		return this.windows.some((w) => w.x < x + 20 + room && w.x + w.w > x - 20 - room && w.y < y + room && w.y + w.h > y - BODY - room);
	}

	/**
	 * Down on the desktop behind app windows: skip how it catches itself or hurts (no one sees it) and run (walk, with less
	 * motion) to the nearest place clear of them, then eat there if hurt; the hearts are lost all the same. False where
	 * nothing hides it, where no place is clear (then the host sends it to another screen), or while the keys steer it.
	 */
	private comeOut() {
		if (this.ledge || this.controlled || !this.hiddenAt(this.pos.x, this.pos.y)) return false;
		const { left, top, right, bottom } = this.area;
		const nearest = (room: number) => {
			let spot: { x: number; y: number } | null = null, best = Infinity;
			for (let x = left; x <= right; x += 20)
				for (let y = top; y <= bottom; y += 20) {
					const d = Math.hypot(x - this.pos.x, (y - this.pos.y) / DEPTH); // the way it walks there
					if (d < best && !this.hiddenAt(x, y, room)) {
						spot = { x, y };
						best = d;
					}
				}
			return spot;
		};
		const spot = nearest(OUT_ROOM) ?? nearest(0);
		if (!spot) return false;
		this.hurtPending = false;
		this.landKind = null;
		if (!this.settings.reduceMotion) this.hurry = HURRY; // before the walk plans its first step
		this.walkTo(spot.x, spot.y, this.hp < MAX_HP && !this.asked ? "eat" : null);
		return true;
	}

	/** Through the air: across at this speed (CSS px/s), up at this one (units/s), tumbling this fast (rad/s). It hurts nobody. */
	private fling(across: number, up: number, spin = clamp(Math.abs(across) / 180, 5, 14) * between(0.7, 1.3)) {
		this.ledge = across ? null : this.ledge;
		if (this.state !== "drop") {
			this.spinQ.identity();
			this.pivotH = BODY_MID;
		}
		this.gv = { x: across, y: 0 };
		this.liftV = -up;
		this.spinW.set(between(-0.4, 0.4) * spin, 0, -Math.sign(across || between(-1, 1)) * spin);
		this.hard = true;
		this.thrown = this.hurtPending = this.grounded = false;
		if (this.state !== "drop") this.setState("drop");
	}

	/** Walk (or run, twice as fast) the way the keys point, staying inside the area. */
	private steerStep(d: { x: number; y: number }, dt: number) {
		const speed = this.settings.walkSpeed * (this.run ? 2 : 1);
		this.steering = true;
		this.comeIn = null; // the keys say where to now
		if (this.state !== "walk") this.setState("walk");
		const step = speed * BLOCK * PX * dt;
		const { left, top, right, bottom } = this.bounds;
		this.pos.x = clamp(this.pos.x + d.x * step, left, right);
		this.pos.y = clamp(this.pos.y + d.y * step, top, bottom);
		this.targetYaw = Math.atan2(d.x, d.y);
		this.walking.dir.set(d.x, d.y / DEPTH).normalize();
		this.walking.heading = this.targetYaw;
		this.walking.stride = strideFor(speed * Math.hypot(d.x, d.y / DEPTH)); // up or down the screen covers more ground
		this.walking.goal = null;
		this.place();
	}

	/** The steps head for the target. */
	private aimSteps() {
		this.walking.dir.set(this.target.x - this.pos.x, (this.target.y - this.pos.y) / DEPTH).normalize();
		this.walking.heading = this.targetYaw;
		this.walking.stride = strideFor(this.settings.walkSpeed * this.hurry);
		this.walking.goal = this.goal.set(this.target.x / PX, this.target.y / (PX * DEPTH));
	}

	private stepToTarget(dt: number) {
		// On the ground: a px down the screen is 1 / DEPTH px toward the viewer.
		const dx = this.target.x - this.pos.x, dy = (this.target.y - this.pos.y) / DEPTH;
		const dist = Math.hypot(dx, dy);
		const full = this.settings.walkSpeed * this.hurry * BLOCK * PX; // ground px/s
		let left: number; // ground px still to go after this frame
		if (this.stopTime < 0) {
			// Speed up over the first moment.
			const speed = full * smooth(Math.min(this.stateTime / WALK_RAMP, 1));
			left = Math.max(0, dist - speed * dt);
			if (left > 0 && left <= (speed * ARRIVE_SECONDS) / 3) {
				// Near: ease out the rest of the way, a cubic that starts at this speed and ends at rest on the target.
				this.stopTime = 0;
				this.stopFrom = left;
				this.stopLength = (3 * left) / speed;
			}
		} else {
			this.stopTime = Math.min(this.stopTime + dt, this.stopLength);
			// Never farther than the target is: setArea puts the target where the body stands.
			left = Math.min(dist, this.stopFrom * (1 - this.stopTime / this.stopLength) ** 3);
		}
		this.aimSteps();
		if (left <= 0) {
			this.pos.x = this.target.x;
			this.pos.y = this.target.y;
			this.place();
			if (this.trip) this.setOut();
			else this.setState(this.arrival ?? "idle");
			return;
		}
		this.pos.x = this.target.x - (dx / dist) * left;
		this.pos.y = this.target.y - (dy / dist) * left * DEPTH;
		this.place();
	}

	/** Hang from the cursor; the shadow below marks where it will land. */
	private followHold(dt: number) {
		this.lift += (LIFT - this.lift) * (1 - Math.exp(-14 * dt));
		const ease = Math.exp(-12 * dt);
		this.grabOff.x *= ease;
		this.grabOff.y *= ease;
		const { left, top, right, bottom } = this.area;
		this.pos.x = clamp(this.hold.x - this.grabOff.x, left, right);
		this.pos.y = clamp(this.hold.y - this.grabOff.y + (this.pivotH + this.lift) * PX, top, bottom);
		this.target = { ...this.pos };
		this.place();
	}

	/**
	 * Swing like a pendulum as the hand moves: sideways moves push it, up and down moves make it heavier or lighter,
	 * and a hard shake swings it over the top. The arms, legs and head lag behind the body and overshoot.
	 */
	private dangle(dt: number) {
		const step = Math.max(dt, 1e-3);
		const k = 1 - Math.exp(-15 * dt);
		const vx = this.vx + ((this.pos.x - this.lastX) / step - this.vx) * k;
		const vy = this.vy + ((this.pos.y - this.lastY) / step - this.vy) * k;
		const ax = (vx - this.vx) / step, ay = (vy - this.vy) / step; // the hand's acceleration on screen (px/s², y down)
		this.vx = vx;
		this.vy = vy;
		this.lastX = this.pos.x;
		this.lastY = this.pos.y;
		const s = this.player.skin;
		s.head.rotation.x = 0.25; // looking down at the ground
		if (this.settings.reduceMotion) {
			this.theta = this.thetaV = this.pitch = this.twist = 0;
			return;
		}
		// Gravity as the body feels it: more while the hand speeds upward, less while it drops (then the arms float up).
		const g = SWING_G * clamp(1 - ay / SWING_G, -0.5, 3);
		const armOut = clamp(0.5 + 0.6 * (1 - g / SWING_G), 0.2, 1.4);
		const n = 4, h = dt / n;
		for (let i = 0; i < n; i++) {
			const th = this.theta;
			const acc = -(g * Math.sin(th) + ax * Math.cos(th)) / SWING_LEN - SWING_DAMP * this.thetaV - SWING_DRAG * this.thetaV * Math.abs(this.thetaV);
			this.thetaV += acc * h;
			this.theta += this.thetaV * h;
			// Each limb chases where it would hang: nearer straight down than the body, and straight out when upside down.
			for (const limb of this.limbs) {
				const rest = limb.side * (limb.arm ? armOut : 0.05);
				const target = this.theta + rest - (limb.arm ? 0.3 : 0.4) * Math.sin(this.theta);
				limb.v += (LIMB_W * LIMB_W * (target - limb.psi) - 2 * LIMB_Z * LIMB_W * limb.v - (LIMB_KICK * ax * Math.cos(limb.psi)) / SWING_LEN) * h;
				limb.psi += limb.v * h;
				const bend = limb.psi - target;
				if (Math.abs(bend) > LIMB_BEND) {
					limb.psi = target + Math.sign(bend) * LIMB_BEND;
					limb.v = this.thetaV;
				}
			}
			this.headV += (HEAD_W * HEAD_W * (this.theta - 0.5 * Math.sin(this.theta) - this.headPsi) - 2 * HEAD_Z * HEAD_W * this.headV) * h;
			this.headPsi += this.headV * h;
			if (Math.abs(this.headPsi - this.theta) > 0.6) {
				this.headPsi = this.theta + Math.sign(this.headPsi - this.theta) * 0.6;
				this.headV = this.thetaV;
			}
			this.twistV += (-36 * (this.twist - clamp(vx / 1500, -0.6, 0.6)) - 6 * this.twistV) * h;
			this.twist += this.twistV * h;
		}
		if (Math.abs(this.theta) > Math.PI) {
			// Over the top: keep the angles small, all by the same full turns.
			const turns = 2 * Math.PI * Math.round(this.theta / (2 * Math.PI));
			this.theta -= turns;
			this.headPsi -= turns;
			for (const limb of this.limbs) limb.psi -= turns;
		}
		this.pitch *= Math.exp(-8 * dt);
		// Kick and flail harder the faster it swings; the kicking starts gently.
		const fast = Math.min(1, Math.abs(this.thetaV) / 8);
		this.kickPhase += dt * (7 + 4 * fast);
		const kick = (0.35 + 0.35 * fast) * Math.sin(this.kickPhase) * Math.min(1, this.stateTime / 0.4);
		s.rightLeg.rotation.x = kick;
		s.leftLeg.rotation.x = -kick;
		s.rightArm.rotation.x = -0.5 * fast * Math.sin(this.kickPhase * 1.3);
		s.leftArm.rotation.x = 0.5 * fast * Math.sin(this.kickPhase * 1.3);
		const [ra, la, rl, ll] = this.limbs;
		s.rightArm.rotation.z = ra.psi - this.theta;
		s.leftArm.rotation.z = la.psi - this.theta;
		s.rightLeg.rotation.z = rl.psi - this.theta;
		s.leftLeg.rotation.z = ll.psi - this.theta;
		s.head.rotation.z = this.headPsi - this.theta;
		s.head.rotation.y = clamp(vx / 2500, -0.5, 0.5); // looking where it is carried
	}

	/**
	 * Let go gently, it falls onto the shadow with one small bounce; from higher up (off a window) it catches itself on
	 * landing (Landing), or sits down hard where the fall costs hearts. Thrown, it flies in an arc tumbling and flailing,
	 * bounces two or three times, falls flat on its face, then pushes itself up and stands.
	 */
	private fall(dt: number) {
		if (this.settings.reduceMotion) {
			this.spinQ.identity();
			this.lift = 0;
			this.gv = { x: 0, y: 0 };
			this.endFall();
			return;
		}
		this.standStill(); // what the limbs swing about
		if (!this.grounded) this.fly(dt);
		else if (this.hard) this.getUp(dt);
		else if (this.landKind === "sit") this.sitDown(dt);
		else if (this.landKind) this.startLanding(this.landKind);
		else {
			this.slide(dt, false);
			this.spinQ.slerp(UPRIGHT, 1 - Math.exp(-10 * dt));
			this.lift = this.clearance() - this.pivotH;
			if (!this.gv.x && !this.gv.y && this.spinQ.angleTo(UPRIGHT) < 0.02) this.endFall();
		}
	}

	private fly(dt: number) {
		if (this.leaving && (this.pos.x < -OUT || this.pos.x > this.area.right + 40 + OUT || this.pos.y - this.lift * PX * Math.cos(TILT) > this.area.bottom + 12 + 2 * OUT)) return this.goAway();
		if (this.hard) {
			this.offset.copy(this.spinW).multiplyScalar(dt);
			const angle = this.offset.length();
			if (angle > 0) this.spinQ.premultiply(this.turnQ.setFromAxisAngle(this.offset.divideScalar(angle), angle));
			const spin = this.bodySpin(this.offset.copy(this.spinW));
			this.springs.tumbling(dt, spin.x, spin.y, spin.z);
		} else {
			this.spinQ.slerp(UPRIGHT, 1 - Math.exp(-10 * dt));
			this.springs.falling(this.stateTime, clamp(this.liftV / FALL_FAST, 0, 1));
		}
		this.slide(dt, true);
		this.liftV += GRAVITY * dt;
		this.lift -= this.liftV * dt;
		// The top of the screen stops the rise softly.
		if (this.liftV < 0 && this.pos.y - (this.lift + this.pivotH + 24) * PX * Math.cos(TILT) < 0) this.liftV = 0;
		if (this.leaving) return; // past the ground, too
		const ground = this.clearance() - this.pivotH;
		if (this.lift > ground || (this.ledge && this.liftV < 0)) return; // in the air, or hopping up from below a window's edge
		this.lift = ground;
		if (this.liftV <= 0) return; // turned into the ground on the way up: just pushed out of it
		if (this.thrown) {
			// Only the first touchdown of a throw can hurt; it also takes speed off the slide.
			this.thrown = false;
			this.impact(Math.hypot(this.hitV.x, this.hitV.y, this.hitLift * PX), SAFE_LANDING);
			this.gv.x *= 0.6;
			this.gv.y *= 0.6;
		}
		if (this.hard) {
			const lost = this.bodySpin(this.offset.copy(this.spinW).multiplyScalar(0.45));
			this.springs.whip(lost.x, lost.z);
			this.spinW.multiplyScalar(0.55);
			if (this.liftV > 25) {
				this.liftV *= -0.5;
				this.gv.x *= 0.8; // each bounce rubs some speed off
				this.gv.y *= 0.8;
				return;
			}
		} else {
			this.springs.landed(clamp(this.liftV / FALL_FAST, 0, 1));
			if (this.hurtPending) {
				this.landKind = "sit";
				this.sitTime = 0;
				this.sitFor = between(...SIT_TIME);
			} else if (this.liftV >= LAND_MID) this.landKind = this.pickLanding();
			else {
				if (this.liftV > 30 && this.dipTime < 0) this.startDip(clamp(this.liftV / 150, 0.3, 0.8));
				if (this.liftV > 40) {
					this.liftV = -Math.min(this.liftV * 0.3, SOFT_BOUNCE);
					return;
				}
			}
		}
		this.liftV = 0;
		this.grounded = true;
		this.groundTime = 0;
		if (!this.hard) return;
		// Fall flat on the face, head to whichever side is nearer; the limbs flop down.
		this.springs.settle();
		this.flopFrom.copy(this.spinQ);
		const left = this.lieQ.setFromEuler(this.euler.set(Math.PI / 2, 0, Math.PI / 2)).angleTo(this.spinQ);
		const right = this.turnQ.setFromEuler(this.euler.set(Math.PI / 2, 0, -Math.PI / 2)).angleTo(this.spinQ);
		this.lieSide = left <= right ? 1 : -1;
		if (this.lieSide < 0) this.lieQ.copy(this.turnQ);
	}

	/**
	 * On the ground after a throw: slide to a stop while falling flat on the face, lie a moment looking at the viewer,
	 * push the chest up on straight arms, then stand up around the toes, which stay on the ground, facing the way the head lay.
	 */
	private getUp(dt: number) {
		const before = this.groundTime;
		this.groundTime += dt;
		const t = this.groundTime;
		const s = this.player.skin;
		if (t < FLOP + LIE) {
			this.slide(dt, false);
			if (t < FLOP) {
				const k = smooth(t / FLOP);
				this.spinQ.slerpQuaternions(this.flopFrom, this.lieQ, k);
			} else {
				this.spinQ.copy(this.lieQ);
				s.head.rotation.y = this.lieSide * 1.2 * smooth(Math.min(1, (t - FLOP) / 0.25)); // turns to look at the viewer
			}
			this.lift = this.clearance() - this.pivotH;
			return;
		}
		if (before < FLOP + LIE) {
			// Stop sliding and plant the toes: from here the body turns around them.
			this.gv = { x: 0, y: 0 };
			this.toesOffset();
			this.toes = { x: this.pos.x + this.offset.x * PX, y: this.lift + this.pivotH + this.offset.y, to: 0 };
			// Standing, the feet must be where they may go: the toes shuffle there while it rises.
			this.offset.set(0, -this.pivotH, 2).applyQuaternion(this.turnQ.setFromAxisAngle(Z_AXIS, (-this.lieSide * Math.PI) / 2).multiply(this.lieQ));
			const { left, right } = this.bounds;
			this.toes.to = clamp(this.toes.x, left + this.offset.x * PX, right + this.offset.x * PX);
		}
		const u = t - FLOP - LIE;
		const push = smooth(Math.min(1, u / PUSH));
		const rise = smooth(clamp((u - PUSH) / RISE, 0, 1));
		const angle = PUSH_ANGLE * push + (Math.PI / 2 - PUSH_ANGLE) * rise;
		this.spinQ.copy(this.lieQ).premultiply(this.turnQ.setFromAxisAngle(Z_AXIS, -this.lieSide * angle));
		// The arms point straight down onto the ground while pushing, then hang again.
		s.rightArm.rotation.x = s.leftArm.rotation.x = (angle - Math.PI / 2) * push * (1 - rise);
		s.head.rotation.y = this.lieSide * 1.2 * (1 - push);
		// The toes stay put (settling onto the ground while pushing); the rest of the body never goes below the ground.
		this.toesOffset();
		this.pos.x = this.toes.x + (this.toes.to - this.toes.x) * rise - this.offset.x * PX;
		this.place();
		this.lift = Math.max(this.toes.y * (1 - push) - this.offset.y, this.clearance()) - this.pivotH;
		if (u >= PUSH + RISE) {
			// Standing, facing the way the head lay: turn the root by that instead of the body.
			this.yaw += (-this.lieSide * Math.PI) / 2;
			this.targetYaw = this.turnFrom = this.turnTo = this.yaw;
			this.turnStart = this.turnRate = 0;
			this.endFall();
		}
	}

	/** Where the toes (the front of the feet) are from the pivot, in the root's space, into `offset`. */
	private toesOffset() {
		return this.offset.set(0, -this.pivotH, 2).applyQuaternion(this.spinQ);
	}

	private endFall() {
		if (!this.comeOut()) this.setState(this.hurtPending ? "hurt" : "idle");
	}

	/** Standing pose, not thrown and in the air or just down: arms resting at the sides. */
	private standStill() {
		const s = this.player.skin;
		s.rightArm.rotation.set(0, 0, -ARM_OUT);
		s.leftArm.rotation.set(0, 0, ARM_OUT);
		s.rightLeg.rotation.set(0, 0, 0);
		s.leftLeg.rotation.set(0, 0, 0);
		s.head.rotation.set(0, 0, 0);
	}

	/** One of the ways to catch itself from a middling height, not the last one, and a stumble only where there is room. */
	private pickLanding(): Landing {
		const ways = (["stumble", "crouch", "balance"] as const).filter((k) => k !== this.lastLanding && (k !== "stumble" || this.stumbleWay()));
		return (this.lastLanding = ways[Math.floor(Math.random() * ways.length)]);
	}

	/**
	 * Which way a stumble goes on the ground (length 1): the way it faces, forward or else back (stepping sideways, a foot
	 * would cross the other); on a window's edge only along it, facing along it. null with no room for it.
	 */
	private stumbleWay() {
		const { left, top, right, bottom } = this.bounds, far = STUMBLE[1];
		if (this.ledge && Math.abs(Math.sin(this.yaw)) < 0.9) return null;
		const x = this.ledge ? Math.sign(Math.sin(this.yaw)) : Math.sin(this.yaw), y = this.ledge ? 0 : Math.cos(this.yaw);
		for (const k of [1, -1]) {
			const to = { x: this.pos.x + k * x * far * PX, y: this.pos.y + k * y * far * PX * DEPTH };
			if (to.x >= left && to.x <= right && to.y >= top && to.y <= bottom) return { x: k * x, y: k * y };
		}
		return null;
	}

	/** Sat down hard on the ground, the legs out in front; after a moment, up (heels on the ground), then Landing "lookup". */
	private sitDown(dt: number) {
		const t = (this.sitTime += dt), s = this.player.skin;
		const k = smooth(Math.min(1, t / 0.12)) * (1 - smooth(clamp((t - this.sitFor) / SIT_RISE, 0, 1)));
		s.rightLeg.rotation.x = s.leftLeg.rotation.x = (-Math.PI / 2) * k;
		this.bodyRise = sitHeight(this.footY, k) - this.footY;
		if (t < this.sitFor) this.springs.sitting();
		if (t >= this.sitFor + SIT_RISE) {
			this.hurtPending = false; // sitting there was the hurt
			this.startLanding("lookup");
		}
	}

	/** On its feet after a fall, catching itself this way. */
	private startLanding(kind: Landing) {
		if (this.comeOut()) return;
		const length = kind === "stumble" ? between(0.9, 1.2) : kind === "crouch" ? between(0.8, 1.05) : kind === "balance" ? between(1, 1.5) : between(1, 1.6);
		const way = kind === "stumble" ? (this.stumbleWay() ?? { x: 0, y: 0 }) : { x: 0, y: 0 }, far = between(...STUMBLE);
		this.landKind = null;
		this.setState("land");
		// The feet stand under the hips now and the legs follow them from this frame on: blended in while the body moves on,
		// a foot would go into the ground. The springs carry them on from how they hung in the air.
		this.steps.stand(this.ground.set(this.pos.x / PX, this.pos.y / (PX * DEPTH)), this.yaw);
		this.feetReady = this.feetKept = true;
		const go = { x: way.x * far * PX, y: way.y * far * PX * DEPTH }; // on screen (px)
		this.landing = { kind, time: 0, length, from: { ...this.pos }, way: go, rub: Math.random() < 0.5, stepping: kind === "stumble" };
		if (kind === "stumble") {
			// The feet step after the body as walking: each lands ahead of it, the last one closing up on where it stops.
			const w = this.walking;
			w.dir.set(way.x, way.y);
			w.heading = this.yaw;
			w.stride = far / Math.ceil(far / STUMBLE_STEP) + 0.3; // a little over, so the way is not cut into one more
			w.goal = this.goal.set((this.pos.x + go.x) / PX, (this.pos.y + go.y) / (PX * DEPTH));
		}
		if (kind === "crouch") this.startDip(between(0.85, 1), 0.8 * length);
		else if (kind !== "lookup") this.startDip(0.35, 0.4);
	}

	/** Catching itself: the stumble carries it a little way (the feet step after it), the rest happen where it stands. */
	private catchItself(dt: number) {
		const l = this.landing;
		if (!l) return this.setState("idle");
		l.time += dt;
		const t = l.time, s = this.player.skin;
		s.rightArm.rotation.z = -ARM_OUT;
		s.leftArm.rotation.z = ARM_OUT;
		switch (l.kind) {
			case "stumble": {
				const u = Math.min(1, t / (0.45 * l.length)), went = 1 - (1 - u) ** 2;
				this.pos.x = l.from.x + l.way.x * went;
				this.pos.y = l.from.y + l.way.y * went;
				this.target = { ...this.pos };
				this.place();
				l.stepping = u < 1; // there: a step still under way finishes under the hips
				if (u < 1) this.springs.stumbling();
				break;
			}
			case "crouch":
				this.springs.crouching(t < 0.45 * l.length);
				break;
			case "balance":
				this.springs.balancing(t, 0.8 * l.length);
				break;
			case "lookup":
				this.springs.lookingUp(t, l.length, l.rub);
				break;
		}
		if (t >= l.length) this.setState(l.kind === "lookup" && this.hp < MAX_HP && !this.asked ? "eat" : "idle"); // hurt, it eats as after "hurt"
	}

	/** A spin (rad/s, as spinW) about the body's own axes instead, in place. */
	private bodySpin(spin: Vector3) {
		return spin.applyQuaternion(this.turnQ.copy(this.spinQ).invert());
	}

	/** Hurt: staggering back, dizzy and swaying round on its feet, or bent over winded; then it eats if it can. */
	private hurting() {
		const t = this.stateTime, k = Math.sin(Math.PI * Math.min(1, t / this.hurtFor));
		if (this.hurtKind === "dizzy") {
			const sway = this.hurtSway + 6 * t, lean = 0.06 * k;
			this.theta = lean * Math.cos(sway);
			this.pitch = 0.6 * lean * Math.sin(sway);
			this.player.skin.head.rotation.z = 0.15 * k * Math.sin(sway - 0.6); // the head lolls after the sway
			this.springs.reeling(sway, k);
		} else if (this.hurtKind === "winded") this.springs.winded(t, k); // bent over by a dip as long (setState)
		else {
			this.pitch = -0.3 * k;
			this.springs.staggering(k);
		}
		if (t >= this.hurtFor) this.setState(this.hp < MAX_HP && !this.asked ? "eat" : "idle");
	}

	/** How high the pivot must be for the lowest point of the turned body to touch the ground (units). */
	private clearance() {
		const e = this.rot.makeRotationFromQuaternion(this.spinQ).elements;
		const low = (r: number, a: number, b: number) => Math.min(r * a, r * b);
		// The body as a box around the pivot: arms out to the sides, head to feet, as deep as the head.
		return -(low(e[1], -8, 8) + low(e[5], -this.pivotH, BODY_H - this.pivotH) + low(e[9], -4, 4));
	}

	/** Move along the ground while thrown; the screen edges stop it like walls. */
	private slide(dt: number, flying: boolean) {
		if (!this.gv.x && !this.gv.y) return;
		if (!flying) {
			const friction = Math.exp(-8 * dt);
			this.gv.x *= friction;
			this.gv.y *= friction;
		}
		const { left, top, right, bottom } = this.area;
		let x = this.pos.x + this.gv.x * dt, y = this.pos.y + this.gv.y * dt;
		this.pastTime = !this.leaving && (x < 0 || x > right + 40) ? this.pastTime + dt : 0;
		const way = this.pastTime > PAST_MAX ? Math.sign(x) : this.gv.x < 0 ? -1 : 1; // long past the edge, the page never moved: back in
		// Coming in from another screen, it is past an edge and goes in; leaving, it goes through; thrown toward another
		// screen, it flies on (see pastEdge).
		if (!this.leaving && (way < 0 ? x < left : x > right) && !this.flyOn(way, flying)) {
			this.impact(Math.abs(this.gv.x), SAFE_WALL);
			x = clamp(x, left, right);
			this.gv.x *= -0.35;
			this.gv.y *= 0.7;
			if (flying && this.hard) {
				const lost = this.bodySpin(this.offset.set(0, 0, 1.5 * this.spinW.z));
				this.springs.whip(lost.x, lost.z);
			}
			this.spinW.z *= -0.5;
			this.hitV.x *= 0.35;
			this.hitV.y *= 0.7;
		}
		if (this.gv.y < 0 ? y < top : y > bottom) {
			this.impact(Math.abs(this.gv.y), SAFE_WALL);
			y = clamp(y, top, bottom);
			this.gv.y *= -0.35;
			this.gv.x *= 0.7;
			this.hitV.y *= 0.35;
			this.hitV.x *= 0.7;
		}
		this.pos.x = x;
		this.pos.y = y;
		this.target = { ...this.pos };
		this.place();
		if (!flying && !this.pastTime && Math.hypot(this.gv.x, this.gv.y) < 20) this.gv = { x: 0, y: 0 }; // past the edge, back in first
	}

	/**
	 * Whether a throw going this way (1 right, -1 left) flies on past the page's edge: another screen is right beside that
	 * edge, from the body (in the air) down to its spot on the ground. Once past the edge it goes on, on the ground too, but
	 * only for PAST_MAX, in case the page never moves there.
	 */
	private flyOn(way: number, flying: boolean) {
		if (this.state !== "drop" || !(flying || this.pastTime > 0) || this.pastTime > PAST_MAX) return false;
		const edge = way > 0 ? this.area.right + 40 : 0, body = this.bodyY();
		return this.screens.some((r) => Math.abs((way > 0 ? r.x : r.x + r.w) - edge) <= 2 && r.y <= body && this.pos.y <= r.y + r.h);
	}

	/**
	 * Thrown past the page's left or right edge, going on out: where its body is (CSS px), for the host to move the page to
	 * the screen there. Coming in from another screen, it is past an edge too, going in.
	 */
	get pastEdge() {
		const x = this.pos.x, out = x < 0 ? this.gv.x < 0 : x > this.area.right + 40 && this.gv.x > 0;
		if (this.state !== "drop" || this.leaving || !out) return null;
		return { x, y: this.bodyY() };
	}

	/** How high the middle of the body is on screen (CSS px). */
	private bodyY() {
		return this.pos.y - (this.lift + this.pivotH) * PX * Math.cos(TILT);
	}

	setScreens(list: { x: number; y: number; w: number; h: number }[]) {
		this.screens = list;
	}

	/** A hit at this speed (CSS px/s). Above the safe speed it costs half hearts, at most 4 hearts a hit. */
	private impact(speed: number, safe: number) {
		if (speed <= safe) return;
		this.setHp(this.hp - Math.min(8, 1 + Math.floor((speed - safe) / 250)));
		this.heartsUntil = this.clock + HEARTS_SECONDS; // also when already at the last half heart
		this.hurtPending = true;
		// One short red flash per hit; hits are at least a bounce apart, far under 3 flashes a second.
		this.flashUntil = this.clock + 0.3;
		this.tint(true);
	}

	private setHp(hp: number) {
		const next = clamp(Math.round(hp), 1, MAX_HP);
		if (next === this.hp) return;
		this.hp = next;
		this.heartsUntil = this.clock + HEARTS_SECONDS;
	}

	/** Take food out of the pocket, eat until healed (at least EAT_MIN), and put the rest back. */
	private eat(dt: number) {
		this.phaseTime += dt;
		const arm = this.player.skin.rightArm;
		const calm = this.settings.reduceMotion;
		switch (this.eatPhase) {
			case "out": {
				const t = Math.min(this.phaseTime / EAT_MOVE.out, 1);
				arm.rotation.x = POCKET_X * Math.sin(Math.PI * t * 0.5);
				this.food.mesh.scale.setScalar(clamp((t - 0.6) / 0.4, 0, 1)); // appears from the pocket
				if (t >= 1) this.nextEatPhase("raise");
				break;
			}
			case "raise": {
				const t = smooth(Math.min(this.phaseTime / EAT_MOVE.raise, 1));
				arm.rotation.x = POCKET_X + (MOUTH_X - POCKET_X) * t;
				arm.rotation.z = MOUTH_Z * t;
				this.player.skin.head.rotation.x = EAT_HEAD * t; // looking down at the food
				if (t >= 1) this.nextEatPhase("eat");
				break;
			}
			case "eat": {
				// Bite after bite: the hand pushes the food up as the head dips into it, and bits fly from the mouth.
				const done = this.hp >= MAX_HP && this.phaseTime >= EAT_MIN;
				this.biteTime += dt;
				if (this.biteTime >= this.biteLength) {
					this.biteTime -= this.biteLength;
					if (done) {
						this.biteSize = 0; // stop between bites, where "away" takes the hand
						this.nextEatPhase("away");
					} else if (calm) this.nextBite(true); // with reduce motion only pauses: the food stays at the mouth
					else this.nextBite();
				}
				const b = this.biteSize * Math.sin((Math.PI * this.biteTime) / this.biteLength) ** 2;
				arm.rotation.x = MOUTH_X - 0.12 * b;
				arm.rotation.z = MOUTH_Z;
				this.player.skin.head.rotation.x = EAT_HEAD + 0.1 * b;
				this.healTimer += dt;
				if (this.healTimer >= HEAL_EVERY) {
					this.healTimer -= HEAL_EVERY;
					this.setHp(this.hp + 1);
				}
				if (!calm && !this.bitten && this.biteSize > 0 && this.biteTime >= this.biteLength / 2) {
					this.bitten = true;
					this.crumbsFromMouth(1 + Math.floor(Math.random() * 3));
				}
				break;
			}
			case "away": {
				const t = smooth(Math.min(this.phaseTime / EAT_MOVE.away, 1));
				arm.rotation.x = MOUTH_X + (POCKET_X - MOUTH_X) * t;
				arm.rotation.z = MOUTH_Z * (1 - t);
				this.player.skin.head.rotation.x = EAT_HEAD * (1 - t);
				this.food.mesh.scale.setScalar(clamp((1 - t) / 0.4, 0, 1)); // into the pocket
				if (t >= 1) this.setState("idle");
				break;
			}
		}
		if (this.food.mesh.scale.x > 0) {
			// Keep the food upright and facing out whatever the arm does (before it shows, the rod may still be shrinking away there).
			this.hand.rotation.x = -arm.rotation.x;
			this.hand.rotation.z = -arm.rotation.z;
		}
	}

	private nextEatPhase(phase: EatPhase) {
		this.eatPhase = phase;
		this.phaseTime = 0;
	}

	/** The next bite's length and size; now and then a pause instead. */
	private nextBite(pause = Math.random() < BITE_PAUSE.chance) {
		this.biteLength = between(...(pause ? BITE_PAUSE.seconds : BITE_SECONDS));
		this.biteSize = pause ? 0 : between(...BITE_SIZE);
		this.bitten = false;
	}

	/** A few bits of the food from the mouth, into the body's space where the crumbs fly. */
	private crumbsFromMouth(count: number) {
		const m = this.body.worldToLocal(this.player.skin.head.localToWorld(this.mouth.set(0, 2, 4.5)));
		for (let i = 0; i < count; i++) this.crumbs.spawn(this.food.art, m.x, m.y, m.z);
	}

	/** Whether what takes this space around the feet fits with them at (x, y), on screen and clear of the icons: null if not, else whether app windows hide any of it. */
	private fits(space: Area, x: number, y: number, icons: number[][]): "seen" | "hidden" | null {
		const x0 = x + space.left - ICON_GAP, x1 = x + space.right + ICON_GAP;
		const y0 = y + space.top - ICON_GAP, y1 = y + space.bottom + ICON_GAP;
		const over = (rx: number, ry: number, rw: number, rh: number) => rx < x1 && rx + rw > x0 && ry < y1 && ry + rh > y0;
		if (x0 < 0 || y0 < 0 || x1 > innerWidth || y1 > innerHeight || icons.some(([ix, iy, iw, ih]) => over(ix, iy, iw, ih))) return null;
		return this.windows.some((w) => over(w.x, w.y, w.w, w.h)) ? "hidden" : "seen";
	}

	/** Lay the pond, sit down, catch fish until the goal, then put everything away. */
	private fish(dt: number) {
		if (this.settings.reduceMotion || (this.settings.wander === "off" && !this.oneFish)) {
			this.setState("idle"); // put away at once, without the moves
			return;
		}
		this.phaseTime += dt;
		const s = this.player.skin, arm = s.rightArm, gear = this.gear;
		const t = Math.min(this.phaseTime / (this.fishPhase === "wait" ? this.fishWait : FISH_MOVE[this.fishPhase]), 1);
		switch (this.fishPhase) {
			case "build": {
				// Face the viewer first; then lay the pond a block a swing, looking at each.
				if (this.turnTime < this.turnLength) {
					this.phaseTime = 0;
					break;
				}
				if (this.phaseTime <= dt) this.blend(); // from standing
				const lay = laying(this.phaseTime, POND_PARTS);
				arm.rotation.x = lay.arm;
				gear.setParts(lay.done);
				this.lookAtPart(lay.at);
				if (t >= 1) this.nextFishPhase("sit");
				break;
			}
			case "sit": {
				// The chair comes out under the character, who sits down and takes out the rod.
				const k = smooth(t);
				this.sitPose(k);
				arm.rotation.x = ROD_ARM * k;
				arm.rotation.z = ROD_ARM_OUT * k;
				gear.rod.rotation.y = ROD_TURN;
				this.player.skin.head.rotation.x = 0.3 * k; // as holdRod: watching the water
				gear.chair.visible = gear.rod.visible = true;
				gear.chair.scale.setScalar(k);
				gear.rod.scale.setScalar(k);
				if (t >= 1) this.cast();
				break;
			}
			case "cast": {
				// Wind up with the hand by the head and the rod tip up behind it, whip it forward over the pond letting go of the
				// bobber on the way, settle back; the bobber flies to the water.
				this.holdRod();
				const p = this.phaseTime, e = (x: number) => smooth(clamp(x, 0, 1));
				const up = e(p / CAST.back), whip = e((p - CAST.back) / CAST.whip), settle = e((p - CAST.back - CAST.whip) / CAST.settle);
				arm.rotation.x = ROD_ARM + CAST_ARM.up * (up - whip) + CAST_ARM.past * (whip - settle);
				gear.rod.rotation.x = CAST_ROD.up * (up - whip) + CAST_ROD.past * (whip - settle);
				this.reach();
				if (p >= CAST.release) {
					if (!gear.bobber.visible) {
						this.releaseAt.copy(this.tip);
						gear.bobber.visible = true;
					}
					const f = Math.min(1, (p - CAST.release) / CAST.fly);
					gear.bobber.position.lerpVectors(this.releaseAt, this.spot, 1 - (1 - f) ** 2); // out fast off the rod, slower on
					gear.bobber.position.y = this.releaseAt.y + (this.spot.y - this.releaseAt.y) * f + CAST_ARC * Math.sin(Math.PI * f);
					gear.setLine(this.tip, gear.bobber.position);
				}
				if (t >= 1) {
					gear.splashAt(this.spot, 5);
					this.fishWait = between(...FISH_WAIT);
					this.nibbles = Array.from({ length: Math.floor(Math.random() * (NIBBLES + 1)) }, () => between(1, this.fishWait - 1.5)).sort((a, b) => a - b);
					this.nextFishPhase("wait");
				}
				break;
			}
			case "wait": {
				// The bobber rocks on the water; a nibble dips it and twitches the rod tip.
				this.holdRod();
				const p = this.phaseTime;
				const nibble = Math.max(0, ...this.nibbles.map((at) => (p >= at && p < at + NIBBLE_SECONDS ? Math.sin((Math.PI * (p - at)) / NIBBLE_SECONDS) : 0)));
				gear.rod.rotation.x = 0.1 * nibble;
				this.reach();
				gear.bobber.position.copy(this.spot);
				gear.bobber.position.y += Math.min(1, p / 0.6) * (0.3 * Math.sin(p * 2.7) + 0.15 * Math.sin(p * 4.3)) - nibble;
				gear.setLine(this.tip, gear.bobber.position);
				if (this.nibbles.some((at) => at <= p && at > p - dt)) gear.splashAt(this.spot, 2);
				this.waitLook(dt, p);
				if (t >= 1) {
					gear.splashAt(this.spot, 6);
					this.nextFishPhase("bite");
				}
				break;
			}
			case "bite":
				// The bobber goes under and the rod tip dips.
				this.holdRod();
				gear.rod.rotation.x = 0.15 * Math.sin(Math.PI * t);
				this.reach();
				gear.bobber.position.copy(this.spot);
				gear.bobber.position.y -= 2.5 * smooth(t);
				gear.setLine(this.tip, gear.bobber.position);
				if (t >= 1) {
					gear.bobber.visible = false;
					gear.fish.visible = true;
					gear.fish.position.copy(this.spot); // drawn before reel places it
					gear.fish.scale.setScalar(0.3);
					gear.splashAt(this.spot, 8);
					this.nextFishPhase("reel");
				}
				break;
			case "reel": {
				// Jerk the rod up; the fish leaps out of the water into the hand.
				this.holdRod();
				const jerk = t < 0.2 ? smooth(t / 0.2) : 1 - smooth(Math.min(1, (t - 0.2) / 0.5));
				arm.rotation.x = ROD_ARM - 0.6 * jerk;
				gear.rod.rotation.x = -0.6 * jerk;
				this.reach();
				const f = smooth(t);
				gear.fish.scale.setScalar(Math.min(1, 0.3 + 3.5 * t));
				gear.fish.position.lerpVectors(this.spot, this.handAt, f);
				gear.fish.position.y += 14 * Math.sin(Math.PI * f);
				gear.fish.rotation.z = 0.5 * Math.sin(this.phaseTime * 25);
				gear.setLine(this.tip, gear.fish.position);
				if (t >= 1) {
					gear.setLine(null);
					this.nextFishPhase("stash");
				}
				break;
			}
			case "stash": {
				// Into the pocket on the right hip.
				this.holdRod();
				this.reach();
				s.body.localToWorld(this.hip.set(-4, -4, 0));
				const f = smooth(t);
				gear.fish.position.lerpVectors(this.handAt, this.hip, f);
				gear.fish.scale.setScalar(1 - f);
				gear.fish.rotation.z = 0;
				if (t >= 1) {
					gear.fish.visible = false;
					if (++this.catches < this.catchGoal) this.cast();
					else this.nextFishPhase("pack");
				}
				break;
			}
			case "pack": {
				// Rod away, stand up as the chair goes, then take the pond apart a swing at a time, the water first.
				const p = this.phaseTime;
				gear.rod.visible = p < 0.3;
				gear.rod.scale.setScalar(Math.max(0, 1 - p / 0.3));
				const sit = 1 - smooth(clamp((p - 0.3) / 0.5, 0, 1));
				this.sitPose(sit);
				s.head.rotation.x = 0.3 * sit;
				gear.chair.visible = sit > 0;
				gear.chair.scale.setScalar(sit);
				if (p < PACK_UP) {
					const away = 1 - smooth(Math.min(1, p / 0.3));
					arm.rotation.x = ROD_ARM * away;
					arm.rotation.z = ROD_ARM_OUT * away;
				} else {
					const lay = laying(p - PACK_UP, POND_PARTS);
					arm.rotation.x = lay.arm;
					gear.setParts(POND_PARTS - lay.done);
					this.lookAtPart(POND_PARTS - 1 - lay.at);
				}
				if (t >= 1) {
					this.setState("idle");
					return;
				}
				break;
			}
		}
		if (this.fishWave >= 0) {
			// Look at the viewer and wave with the free hand raised beside the head, as the wave reaction does with the right.
			const w = (this.fishWave += dt);
			const k = smooth(clamp(w / WAVE_RAISE, 0, 1)) * (1 - smooth(clamp((w - WAVE_SECONDS + WAVE_LOWER) / WAVE_LOWER, 0, 1)));
			const toHead = k * k * Math.sin((Math.PI * Math.max(0, w - WAVE_RAISE / 2)) / WAVE_HALF); // toward the head and out, growing in and out with the raise
			const reach = (WAVE_TO[1][1] - WAVE_TO[0][1]) / 2;
			s.leftArm.rotation.x = WAVE_UP[0] * k;
			s.leftArm.rotation.z = -k * WAVE_UP[1] + reach * toHead; // the left arm: the right's angles mirrored
			if (w > WAVE_SECONDS - WAVE_LOWER) this.homeLook();
			else {
				this.headTarget = 0;
				this.lookPitch = VIEWER_PITCH;
			}
			if (w >= WAVE_SECONDS) {
				this.fishWave = -1;
				this.glancing = false;
				this.fishLookTimer = between(2, 5);
			}
		}
		if (gear.rod.visible) this.hand.quaternion.copy(arm.quaternion).invert(); // the rod keeps pointing forward and up
	}

	private nextFishPhase(phase: FishPhase) {
		this.fishPhase = phase;
		this.phaseTime = 0;
		this.homeLook();
		this.glancing = false;
		this.fishLookTimer = between(2, 5);
	}

	/** Where the head goes in this phase when not glancing: seated, at the bobber (or where it lands); ahead otherwise
	 * (building and packing look at each block). */
	private homeLook() {
		if (this.fishPhase === "build" || this.fishPhase === "sit" || this.fishPhase === "pack") this.headTarget = this.lookPitch = 0;
		else this.watchBobber(this.fishPhase === "bite" || (this.fishPhase === "wait" && this.nibbles.some((at) => at <= this.phaseTime)));
	}

	/** Watch the bobber's spot: partly turned to it, or, intent after a nibble, right at it and further down. */
	private watchBobber(intent: boolean) {
		const p = this.root.worldToLocal(this.look.copy(this.spot)); // from the feet, as the character faces
		const turn = wrapAngle(Math.atan2(p.x, p.z));
		this.headTarget = intent ? turn : BOBBER_LOOK.turn * turn;
		this.lookPitch = intent ? NIBBLE_PITCH : BOBBER_LOOK.pitch;
	}

	/** Turn the head toward pond part i, standing (building or taking apart); right under the feet, just look down. */
	private lookAtPart(i: number) {
		const p = this.gear.partAt(i, this.look);
		const d = Math.hypot(p.x, p.z);
		this.headTarget = d < 8 ? 0 : clamp(wrapAngle(Math.atan2(p.x, p.z) - this.yaw), -1.1, 1.1);
		this.lookPitch = clamp(Math.atan2(EYE_HEIGHT - p.y, d), 0.15, 0.85);
	}

	/** Waiting for a bite: now and then look up at the viewer or around, then back at the bobber; after a nibble, lean in and watch. */
	private waitLook(dt: number, p: number) {
		if (this.fishWave >= 0) return;
		if (this.nibbles.some((at) => at <= p)) {
			this.watchBobber(true);
			return;
		}
		this.fishLookTimer -= dt;
		if (this.fishLookTimer > 0) return;
		this.glancing = !this.glancing;
		if (!this.glancing) {
			this.watchBobber(false);
			this.fishLookTimer = between(3, 7);
		} else {
			const viewer = Math.random() < 0.4;
			this.headTarget = viewer ? 0 : between(-0.5, 0.5);
			this.lookPitch = viewer ? VIEWER_PITCH : between(-0.25, 0.05);
			this.fishLookTimer = between(1, 1.8);
		}
	}

	/** Pick a landing spot on the water and cast. */
	private cast() {
		this.gear.waterSpot(this.spot);
		this.nextFishPhase("cast");
	}

	/** Legs forward and body down onto the chair; k from 0 (standing) to 1 (seated). */
	private sitPose(k: number) {
		const s = this.player.skin;
		s.rightLeg.rotation.x = s.leftLeg.rotation.x = (-Math.PI / 2) * k;
		this.bodyRise = -SIT_DROP * k;
	}

	/** Seated, holding the rod out, watching the water. */
	private holdRod() {
		this.sitPose(1);
		const arm = this.player.skin.rightArm;
		arm.rotation.x = ROD_ARM;
		arm.rotation.z = ROD_ARM_OUT;
		this.gear.rod.rotation.set(0, ROD_TURN, 0); // turned first, then tilted (rotation.x) in its own upright plane
		this.player.skin.head.rotation.x = 0.3;
	}

	/** World positions of the rod tip and the right hand for this frame's pose. */
	private reach() {
		this.hand.quaternion.copy(this.player.skin.rightArm.quaternion).invert();
		this.gear.rodTip.getWorldPosition(this.tip);
		this.hand.getWorldPosition(this.handAt);
	}

	private tint(on: boolean) {
		for (const m of this.skinMaterials) m.color.setRGB(1, on ? 0.45 : 1, on ? 0.45 : 1);
	}

	private lookAround(dt: number) {
		this.lookTimer -= dt;
		if (this.lookTimer > 0) return;
		const calm = this.settings.reduceMotion;
		if (this.arrivalLook) {
			this.headTarget = (Math.random() < 0.5 ? -1 : 1) * between(0.4, 0.6);
			this.lookPitch = calm ? 0 : between(-0.1, 0.15);
			this.lookTimer = between(0.9, 1.6);
			this.arrivalLook = false;
		} else if (this.stateTime < LOOK_AFTER) {
			this.headTarget = this.lookPitch = 0;
			this.lookTimer = LOOK_AFTER - this.stateTime + between(0, 1.5);
		} else {
			// Somewhere new each time: now and then straight ahead, else to one side, often a little up or down as well.
			const was = [this.headTarget, this.lookPitch];
			do {
				const ahead = Math.random() < 0.3, r = Math.random();
				this.headTarget = ahead ? 0 : between(-0.6, 0.6);
				this.lookPitch = calm || ahead || r < 0.4 ? 0 : r < 0.7 ? between(0.12, 0.3) : between(-0.35, -0.12);
			} while (Math.hypot(this.headTarget - was[0], this.lookPitch - was[1]) < 0.25);
			this.lookTimer = between(3, 8);
		}
	}

	/** Now and then move the hips over one foot, or back between the feet; never to the same side twice running. */
	private shiftWeight(dt: number) {
		this.weightTimer -= dt;
		if (this.weightTimer > 0) return;
		this.weightTimer = between(...WEIGHT_EVERY);
		if (this.weightTarget !== 0 && Math.random() < 0.5) this.weightTarget = 0;
		else {
			this.weightSide = this.weightSide ? -this.weightSide : Math.random() < 0.5 ? -1 : 1;
			this.weightTarget = this.weightSide * between(...WEIGHT_SHIFT);
		}
	}

	/** How much the breath and each arm's sway (right, left) show in this state: only what is still and free. */
	private breathWant(): number[] {
		const calm = this.settings.reduceMotion;
		switch (this.state) {
			case "idle":
			case "turn":
				return [calm ? 0 : 1, 1, 1];
			case "react":
				// Only what the reaction leaves free: the arms while nodding, the head and left arm while waving.
				return this.reaction === "nod" ? [0, 1, 1] : this.reaction === "wave" ? [calm ? 0 : 1, 0, 1] : [0, 0, 0];
			case "eat":
				return calm ? [0, 0, 0] : [1, 0, 1]; // the right hand holds the food
			case "fish":
				return [1, 0, this.fishWave >= 0 ? 0 : 1]; // the right hand holds the rod, the left waves now and then
			default: // nothing free; asleep, the chest rises its own way (Sleeping)
				return [0, 0, 0];
		}
	}
}

function zTexture(): CanvasTexture {
	const c = document.createElement("canvas");
	c.width = c.height = 6;
	const ctx = c.getContext("2d")!;
	// A pixel "Z": white with a dark shadow so it reads on any wallpaper.
	for (const [color, off] of [["#1b2433", 1], ["#ffffff", 0]] as const) {
		ctx.fillStyle = color;
		for (let i = 0; i < 5; i++) {
			ctx.fillRect(i + off, off, 1, 1);
			ctx.fillRect(i + off, 4 + off, 1, 1);
			ctx.fillRect(4 - i + off, i + off, 1, 1);
		}
	}
	return finish(new CanvasTexture(c));
}
