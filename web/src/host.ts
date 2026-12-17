import type { AppWindow } from "./ledges";

// Messages to and from the desktop app (WebView2). In a plain browser there is no host and sends do nothing.

export type FromHost =
	| { type: "settings"; skinModel: string; nameTag: boolean; nameTagText: string; walkSpeed: number; wander: string; reduceMotion: boolean; climbWindows: boolean }
	| { type: "skin"; dataUrl: string | null; own: boolean } // own: the user's; else the game's default skin, or null without the game
	| { type: "idle"; ms: number }
	| { type: "pause"; value: boolean }
	| { type: "control"; on: boolean }
	| { type: "input"; key: string; down: boolean } // up, down, left, right, run, jump
	| { type: "goto"; x: number; y: number } // CSS px
	| { type: "icons"; rects: number[][] | null } // desktop icons, [x, y, w, h] in CSS px; null when unknown
	| { type: "windows"; list: AppWindow[] } // the app windows in sight, front to back; none when not to stand on them
	| { type: "act"; action: string } // one of the action wheel's, from the tray menu
	| { type: "leave"; dx: number; dy: number; shown: boolean } // windows hide this screen: off to the next one (right: dx 1, down: dy 1); shown: it may be seen going
	| { type: "enter"; dx: number; dy: number; w: number; h: number } // there now: come in, going the same way, once the page is this big (CSS px)
	| { type: "carry" } // held over another screen: hide, then say carryReady, before the host moves this page there
	| { type: "carried"; dx: number; dy: number } // this page moved this far (CSS px): show it again
	| { type: "screens"; list: { x: number; y: number; w: number; h: number }[] } // the other screens' work areas, from this page's corner (CSS px)
	| { type: "closeWheel" } // a press outside the wheel, anywhere on the PC
	| { type: "mcTextures"; textures: Record<string, string> | null }; // the game's textures as data URLs, by path; null when not found

/** Below every app window, in front of them all, or right above this one. */
export type Place = "desktop" | "front" | number;

export type ToHost =
	| { type: "ready" }
	| { type: "findIcons" }
	| { type: "hit"; rects: number[][] } // [x, y, w, h] in CSS px
	| { type: "wheel"; open: boolean } // while open, the host watches for presses elsewhere
	| { type: "place"; on: Place } // where the page belongs among the app windows
	| { type: "gone" } // the character has left this screen
	| { type: "reach"; x: number; y: number } // held, the hand is past this page's edge here (CSS px); thrown, the body
	| { type: "carryReady" } // hidden after "carry": the page can move
	| { type: "state"; state: string }
	| { type: "skin"; status: string }
	| { type: "log"; text: string }; // a problem the page worked around, for the app log

interface WebView {
	postMessage(message: unknown): void;
	addEventListener(type: "message", listener: (e: { data: unknown }) => void): void;
}
const webview = (window as unknown as { chrome?: { webview?: WebView } }).chrome?.webview;

export const host = {
	available: !!webview,
	send(message: ToHost) {
		webview?.postMessage(message);
	},
	listen(handler: (message: FromHost) => void) {
		webview?.addEventListener("message", (e) => handler(e.data as FromHost));
	},
};
