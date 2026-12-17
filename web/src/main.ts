import { AmbientLight, DirectionalLight, OrthographicCamera, Scene, WebGLRenderer } from "three";
import { Action, Character, PX, Settings, SkinModel, Wander } from "./character";
import { drawHearts, HEARTS_HEIGHT, HEARTS_WIDTH } from "./hearts";
import { host, type Place } from "./host";
import type { AppWindow } from "./ledges";
import { Wheel } from "./wheel";

const canvas = document.getElementById("scene") as HTMLCanvasElement;
const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: false, powerPreference: "low-power" });
renderer.setClearColor(0x000000, 0);
const scene = new Scene();
const camera = new OrthographicCamera(0, 1, 0, -1, -500, 500);
scene.add(new AmbientLight(0xffffff, 1.8));
const sun = new DirectionalLight(0xffffff, 1.3);
sun.position.set(0.4, 1, 1);
scene.add(sun);

const settings: Settings = { walkSpeed: 2.5, wander: "normal", reduceMotion: false, climbWindows: true };
const character = new Character(settings);
scene.add(character.root, character.props);
let wheelLater = false; // asked for while climbing or jumping: it opens once it is there
character.onStateChange = (state) => {
	if (state === "drop" || state === "away") wheel.close(); // the window it stood on is gone, or it went to another screen
	if (state === "held" || state === "drop" || state === "away") wheelLater = false;
	else if (state === "idle" && wheelLater) {
		wheelLater = false;
		openWheel();
	}
	host.send({ type: "state", state });
};

// Fishing and the bed need a spot clear of the desktop icons; the host reads where they are (a plain browser has none).
let icons: number[][] | null = null;
// Checks can report their own PC idle time (ms): 0 keeps the character awake, a long one puts it to sleep.
let checkIdle: number | null = null;
character.onWantIcons = () => (host.available ? host.send({ type: "findIcons" }) : character.gotIcons([]));

// The app windows to stand on (with reduce motion, only to keep clear of), and where among them the host last heard this page belongs.
let windows: AppWindow[] = [];
let place: Place = "desktop";
function applyWindows() {
	character.setWindows(settings.reduceMotion ? windows.map((w) => ({ ...w, stand: false })) : windows);
}
function reportPlace() {
	if (character.layer === place) return;
	place = character.layer;
	host.send({ type: "place", on: place });
}

// To another screen: when it has left this one, the host moves this page there and says to come in.
let arriving: { dx: number; dy: number; w: number; h: number } | null = null;
let emptyFrames = -1; // still to draw without it before saying so, or the next screen would show the last frame with it; -1: none
character.onGone = () => (emptyFrames = 2);
function arrive(now = false) {
	// The size as resize() left it: the window may be bigger already, and resize() would push the character back inside.
	if (!arriving || (!now && (Math.abs(camera.right * PX - arriving.w) > 2 || Math.abs(camera.bottom * PX + arriving.h) > 2))) return;
	const { dx, dy } = arriving;
	arriving = null;
	character.enter(dx, dy);
}

// Motion: the app setting or the system "reduce motion" preference.
let userReduceMotion = false;
const prefersReduced = matchMedia("(prefers-reduced-motion: reduce)");
function applyMotion() {
	settings.reduceMotion = userReduceMotion || prefersReduced.matches;
	character.resetWander();
	applyWindows();
}
prefersReduced.addEventListener("change", applyMotion);
applyMotion();

// The page covers the screen's work area; 1 world unit is PX CSS pixels, y grows downward on screen.
function resize() {
	const w = innerWidth, h = innerHeight;
	renderer.setPixelRatio(devicePixelRatio);
	renderer.setSize(w, h);
	camera.right = w / PX;
	camera.bottom = -h / PX;
	camera.updateProjectionMatrix();
	// Keep the whole body on screen: the head is about 100 px above the feet.
	character.setArea({ left: 40, top: 120, right: w - 40, bottom: h - 12 });
	arrive();
}
addEventListener("resize", resize);
resize();

// The host lets clicks reach the page only over these boxes (head, body, arms, legs; while open, the action wheel), so the
// space around the character stays clickable.
let rects: number[][] = [];
let rectsKey = "";
const PAD = 4; // a slightly larger target than the drawn body
const over = (x: number, y: number) => rects.some(([rx, ry, rw, rh]) => x >= rx && x <= rx + rw && y >= ry && y <= ry + rh);

function reportHit() {
	const floor = Math.floor(character.ledgeY ?? Infinity); // on a window, clicks below its edge are the window's; whole px, as the host reads them
	rects = character.currentState === "away" ? [] : character.screenRects(camera, innerWidth, innerHeight).map(([x, y, w, h]) => {
		const top = Math.min(Math.floor(y - PAD), floor);
		return [Math.floor(x - PAD), top, Math.ceil(w + PAD * 2), Math.min(Math.ceil(h + PAD * 2), floor - top)];
	});
	const all = wheel.rect ? [...rects, wheel.rect] : rects;
	const key = all.join(";");
	if (key !== rectsKey) {
		rectsKey = key;
		host.send({ type: "hit", rects: all });
	}
}

/** Hang an element above the head (and the name tag): its bottom edge sits there, but it never leaves the screen. */
function placeAboveHead(el: HTMLElement) {
	if (el.hidden || !rects[0]) return;
	const [x, , w] = rects[0]; // over the head, above the highest part (upside down while swinging, that is not the head)
	const y = Math.min(...rects.map((r) => r[1]));
	const half = el.offsetWidth / 2;
	el.style.left = `${Math.min(Math.max(x + w / 2, half + 2), innerWidth - half - 2)}px`;
	el.style.top = `${Math.max(y - (character.hasNameTag ? 26 : 2), el.offsetHeight + 2)}px`;
}

// Control mode is shown in words above the head, not only by how the character acts.
const modeLabel = document.getElementById("mode") as HTMLDivElement;

// Hearts above the head for a few seconds after a hit or a change; also told as text to assistive tech.
const hearts = document.getElementById("hearts") as HTMLCanvasElement;
hearts.width = HEARTS_WIDTH;
hearts.height = HEARTS_HEIGHT;
hearts.style.width = `${HEARTS_WIDTH * 2}px`;
hearts.style.height = `${HEARTS_HEIGHT * 2}px`;
let heartsHp = -1;
function showHearts() {
	const shown = character.heartsShown;
	if (hearts.hidden === shown) hearts.hidden = !shown;
	if (!shown) return;
	if (character.health !== heartsHp) {
		heartsHp = character.health;
		drawHearts(hearts, heartsHp);
		hearts.setAttribute("aria-label", `체력: 하트 10칸 중 ${heartsHp / 2}칸`);
	}
	placeAboveHead(hearts);
}

// A few words above the head for a moment, when it cannot do what was asked.
const say = document.getElementById("say") as HTMLDivElement;
let sayTimer = 0;
character.onNoSpot = () => {
	say.textContent = "낚시할 자리를 못 찾았어요";
	say.hidden = false;
	placeAboveHead(say);
	clearTimeout(sayTimer);
	sayTimer = setTimeout(() => (say.hidden = true), 4000);
};

// The action wheel, opened by a right click on the character or a long press; a press anywhere else closes it.
const wheel = new Wheel(document.getElementById("wheel") as HTMLElement, (action) => character.ask(action), () => {
	character.attend(false);
	reportHit();
	host.send({ type: "wheel", open: false });
});
function openWheel() {
	if (character.currentState === "trip") wheelLater = true;
	if (wheel.isOpen || ["held", "drop", "land", "hurt", "trip", "away"].includes(character.currentState)) return;
	character.noteInput();
	character.attend(true);
	// Around the middle of the body, also seated or lying.
	const x0 = Math.min(...rects.map((r) => r[0])), x1 = Math.max(...rects.map((r) => r[0] + r[2]));
	const y0 = Math.min(...rects.map((r) => r[1])), y1 = Math.max(...rects.map((r) => r[1] + r[3]));
	wheel.open((x0 + x1) / 2, (y0 + y1) / 2, (action) => character.can(action));
	reportHit();
	host.send({ type: "wheel", open: true });
}

// A short click makes the character react. Moving 6 px while pressed picks it up; small hand shakes during a click do not.
// Pressed still, it opens the action wheel after 0.5 s; in the air, or down after a throw, it is caught after 0.3 s.
const HOLD_MS = 500;
const CATCH_MS = 300;
const DRAG_PX = 6;
type Sample = { x: number; y: number; t: number };
// quiet: the press opened or closed the wheel, so letting go does nothing more.
let press: { id: number; x: number; y: number; t: number; lastX: number; lastY: number; held: boolean; quiet: boolean; samples: Sample[] } | null = null;
let rightPress = false; // the last press was a right one on the character, with the wheel closed

/** Hand speed over the last 0.1 s, in CSS px/s; zero when the hand had stopped before letting go. */
function handVelocity(now: number) {
	const s = press!.samples;
	const last = s[s.length - 1];
	if (!last || now - last.t > 80) return { x: 0, y: 0 };
	const first = s.find((p) => last.t - p.t <= 100) ?? last;
	const dt = (last.t - first.t) / 1000;
	return dt < 0.016 ? { x: 0, y: 0 } : { x: (last.x - first.x) / dt, y: (last.y - first.y) / dt };
}
function pickUp() {
	if (!press || press.held) return;
	press.held = true;
	wheel.close();
	character.pickUp(press.x, press.y);
	character.holdAt(press.lastX, press.lastY);
}
canvas.addEventListener("pointerdown", (e) => {
	const closed = wheel.close();
	const on = over(e.clientX, e.clientY);
	rightPress = e.button === 2 && on && !closed;
	if (e.button !== 0 || press || !on) return;
	press = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), lastX: e.clientX, lastY: e.clientY, held: false, quiet: closed, samples: [] };
	canvas.setPointerCapture(e.pointerId); // keep getting moves while dragging
});
canvas.addEventListener("pointermove", (e) => {
	if (!press || e.pointerId !== press.id || e.timeStamp < carriedAt) return;
	press.lastX = e.clientX;
	press.lastY = e.clientY;
	press.samples.push({ x: e.clientX, y: e.clientY, t: e.timeStamp });
	while (press.samples.length > 2 && e.timeStamp - press.samples[0].t > 150) press.samples.shift();
	if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > DRAG_PX) pickUp();
	if (press.held) {
		character.holdAt(e.clientX, e.clientY);
		reach(e);
	}
});

// Held (or thrown) past the edge of this page's screen: over another screen, the host takes the page there. It is hidden
// while the page moves, or that screen would show the last frame with it where it was.
let reachedAt = -Infinity;
let carrying = false;
let carriedAt = -Infinity; // pointer moves from before this were measured from where the page was
let showNext = false;
function reach(e: PointerEvent) {
	const inside = e.clientX >= 0 && e.clientY >= 0 && e.clientX < innerWidth && e.clientY < innerHeight;
	if (inside || carrying || e.timeStamp - reachedAt < 100) return;
	reachedAt = e.timeStamp;
	host.send({ type: "reach", x: e.clientX, y: e.clientY });
}
function carried(dx: number, dy: number) {
	carrying = false;
	carriedAt = performance.now();
	character.shift(-dx, -dy);
	if (press) {
		for (const p of [press, ...press.samples]) {
			p.x -= dx;
			p.y -= dy;
		}
		press.lastX -= dx;
		press.lastY -= dy;
	}
	showNext = true; // once drawn where it is now
}
function release(e: PointerEvent, click: boolean) {
	if (!press || e.pointerId !== press.id) return;
	if (press.held) {
		// Letting go with a moving hand throws; a lost capture just drops.
		const v = click ? handVelocity(e.timeStamp) : { x: 0, y: 0 };
		character.drop(v.x, v.y);
	} else if (click && !press.quiet) character.onClick();
	press = null;
}
canvas.addEventListener("pointerup", (e) => release(e, true));
canvas.addEventListener("pointercancel", (e) => release(e, false));
canvas.addEventListener("lostpointercapture", (e) => release(e, false));
addEventListener("contextmenu", (e) => {
	e.preventDefault();
	if (rightPress && !press) openWheel();
	rightPress = false;
});
if (!host.available) addEventListener("pointermove", () => character.noteInput());

// Skin from the host as a data URL, so the pixels are readable.
let skinStatus = "default";
function loadSkin(dataUrl: string | null, own: boolean) {
	const done = (status: string) => {
		skinStatus = status;
		host.send({ type: "skin", status });
	};
	const builtIn = () => {
		character.setSkin(null);
		done("default");
	};
	if (!dataUrl) return builtIn();
	const img = new Image();
	img.onload = () => {
		const worn = character.setSkin(img);
		if (own) done(worn ? "loaded" : "blocked");
		else if (worn) done("default");
		else builtIn();
	};
	img.onerror = () => (own ? done("load error") : builtIn());
	img.src = dataUrl;
}

// Render loop at a fixed frame rate: 30 a second, 60 while the character moves fast (fastMotion). A timer waits out most of
// each frame and only then asks for an animation frame: asking every frame would wake the page at the screen's refresh
// rate (480 times a second here) to draw 30.
const FPS = 30;
const FAST_FPS = 60;
const frameMs = () => 1000 / (character.fastMotion ? FAST_FPS : FPS);
const EARLY_MS = 4; // ask for the animation frame this long before the draw is due
let last = -1; // -1: take the next frame's time as the start
let raf = 0;
let timer = 0;
let paused = false;
const stats = { frames: 0, avgMs: 0 };
function schedule() {
	const wait = last < 0 ? 0 : last + frameMs() - EARLY_MS - performance.now();
	timer = setTimeout(() => (raf = requestAnimationFrame(frame)), Math.max(0, wait));
}
function frame(now: number) {
	if (last < 0) {
		last = now;
		schedule();
		return;
	}
	const gap = now - last;
	if (gap < frameMs() - 2) {
		raf = requestAnimationFrame(frame);
		return;
	}
	last = now;
	schedule();
	if (press && !press.held && !press.quiet) {
		const falling = character.currentState === "drop";
		if (now - press.t >= (falling ? CATCH_MS : HOLD_MS)) {
			if (falling) pickUp();
			else {
				openWheel();
				press.quiet = wheel.isOpen;
			}
		}
	}
	character.update(Math.min(gap / 1000, 0.1));
	const past = character.pastEdge; // thrown past the edge: over another screen, the host takes the page there too
	if (past && !carrying && now - reachedAt >= 100) {
		reachedAt = now;
		host.send({ type: "reach", ...past });
	}
	renderer.render(scene, camera);
	if (emptyFrames >= 0 && emptyFrames-- === 0) host.send({ type: "gone" });
	reportPlace();
	reportHit();
	placeAboveHead(modeLabel);
	placeAboveHead(say);
	showHearts();
	if (showNext) {
		showNext = false;
		document.body.style.visibility = "";
	}
	stats.frames++;
	stats.avgMs += (gap - stats.avgMs) * 0.05;
}
function setPaused(value: boolean) {
	if (value === paused) return;
	paused = value;
	clearTimeout(timer);
	cancelAnimationFrame(raf);
	if (paused) wheel.close();
	else {
		last = -1;
		schedule();
	}
}
schedule();

host.listen((m) => {
	switch (m.type) {
		case "settings":
			character.setModel(m.skinModel as SkinModel);
			character.setNameTag(m.nameTag, m.nameTagText);
			settings.walkSpeed = m.walkSpeed;
			settings.wander = m.wander as Wander;
			userReduceMotion = m.reduceMotion;
			settings.climbWindows = m.climbWindows;
			applyMotion();
			break;
		case "skin":
			loadSkin(m.dataUrl, m.own);
			break;
		case "mcTextures":
			for (const loading of character.useGameTextures(m.textures)) loading.catch((e: Error) => host.send({ type: "log", text: e.message }));
			break;
		case "idle":
			character.syncIdle(checkIdle ?? m.ms);
			break;
		case "pause":
			setPaused(m.value);
			break;
		case "control":
			character.setControl(m.on);
			modeLabel.hidden = !m.on;
			placeAboveHead(modeLabel);
			break;
		case "input":
			character.setKey(m.key, m.down);
			break;
		case "goto":
			character.goTo(m.x, m.y);
			break;
		case "icons":
			icons = m.rects;
			character.gotIcons(m.rects);
			break;
		case "windows":
			windows = m.list;
			applyWindows();
			break;
		case "act":
			character.ask(m.action as Action);
			break;
		case "leave":
			character.leave(m.dx, m.dy, m.shown);
			break;
		case "enter":
			arriving = m;
			arrive();
			setTimeout(() => arriving === m && arrive(true), 1000); // come in anyway, even if the size never comes out right
			break;
		case "carry":
			carrying = true;
			document.body.style.visibility = "hidden";
			requestAnimationFrame(() => requestAnimationFrame(() => host.send({ type: "carryReady" }))); // drawn hidden by then
			break;
		case "carried":
			carried(m.dx, m.dy);
			break;
		case "screens":
			character.setScreens(m.list);
			break;
		case "closeWheel":
			wheel.close();
			break;
	}
});
if (location.hash === "#away") character.goAway(); // the host opened the page again, and tells it to enter
host.send({ type: "ready" });

// State and a walk hook for checks from devtools.
(window as unknown as { __wp: object }).__wp = {
	stats,
	settings,
	get state() {
		return character.currentState;
	},
	get pos() {
		return { ...character.pos };
	},
	get rects() {
		return rects;
	},
	get paused() {
		return paused;
	},
	get skin() {
		return skinStatus;
	},
	get control() {
		return character.isControlled;
	},
	get reaction() {
		return character.currentReaction;
	},
	get hp() {
		return character.health;
	},
	get flashing() {
		return character.isFlashing;
	},
	get hearts() {
		return !hearts.hidden;
	},
	get food() {
		return character.holdingFood;
	},
	get fishing() {
		return character.fishingPhase;
	},
	get icons() {
		return icons;
	},
	get pose() {
		return character.poseForChecks;
	},
	get facing() {
		return character.facingForChecks;
	},
	get swing() {
		return character.swingForChecks;
	},
	get parts() {
		return character.partsForChecks;
	},
	get sleep() {
		return character.sleepForChecks;
	},
	get bed() {
		return character.bedForChecks;
	},
	get wheel() {
		return wheel.rect;
	},
	get place() {
		return place;
	},
	get windows() {
		return windows;
	},
	walkTo: (x: number, y: number) => character.walkTo(x, y),
	react: (name: Parameters<typeof character.react>[0]) => character.react(name),
	fish: () => character.onWantIcons(),
	keepAwake: (on: boolean) => {
		checkIdle = on ? 0 : null;
		if (on) character.noteInput();
	},
	pretendIdle: (ms: number) => {
		checkIdle = ms;
		character.syncIdle(ms);
	},
	// Checks can run while a full-screen app has paused drawing; the host pauses again on its next change.
	setPaused,
};
