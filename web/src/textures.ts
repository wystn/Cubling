import { CanvasTexture, Color, MeshBasicMaterial, NearestFilter, RepeatWrapping, SRGBColorSpace } from "three";

export function finish<T extends CanvasTexture>(tex: T): T {
	tex.magFilter = NearestFilter;
	tex.minFilter = NearestFilter;
	tex.generateMipmaps = false;
	tex.wrapS = tex.wrapT = RepeatWrapping;
	tex.colorSpace = SRGBColorSpace;
	return tex;
}

/** One of the game's textures (data URLs from the host, by path), decoded; rejects naming the path when it is missing or broken. */
export function gameImage(urls: Record<string, string>, path: string): Promise<HTMLImageElement> {
	const img = new Image();
	img.src = urls[path] ?? "";
	return img.decode().then(
		() => img,
		() => Promise.reject(new Error(`game texture not loaded: ${path}`)),
	);
}

export function canvas(w: number, h: number) {
	const c = document.createElement("canvas");
	c.width = w;
	c.height = h;
	return c;
}

/** Block-style light by face: top full, the faces toward the viewer 0.8, left and right 0.6, bottom 0.5. */
export const lit = (k: number) => new MeshBasicMaterial({ color: new Color().setRGB(k, k, k, SRGBColorSpace) });

// Built-in default skin: an original winter outfit, used unless the host sends a skin (the user's own, or the game's default).
export function drawDefaultSkin(): HTMLCanvasElement {
	const c = document.createElement("canvas");
	c.width = c.height = 64;
	const ctx = c.getContext("2d")!;
	const rect = (x: number, y: number, w: number, h: number, color: string) => {
		ctx.fillStyle = color;
		ctx.fillRect(x, y, w, h);
	};
	const SKIN = "#f1c9a5", HAIR = "#5b3b22", SWEATER = "#2f7d5b", PANTS = "#34415e", BOOTS = "#4a3426", HAT = "#c73b3b";
	// Head base and hair.
	rect(0, 0, 32, 16, SKIN);
	rect(8, 0, 8, 8, HAIR);
	rect(24, 0, 8, 8, HAIR);
	rect(0, 8, 32, 2, HAIR);
	rect(24, 8, 8, 8, HAIR);
	rect(0, 10, 2, 3, HAIR);
	rect(22, 10, 2, 3, HAIR);
	// Face.
	rect(9, 11, 2, 2, "#ffffff");
	rect(10, 11, 1, 2, "#2b2f4a");
	rect(13, 11, 2, 2, "#ffffff");
	rect(13, 11, 1, 2, "#2b2f4a");
	rect(9, 13, 1, 1, "#f2a3a3");
	rect(14, 13, 1, 1, "#f2a3a3");
	rect(11, 14, 2, 1, "#b5654f");
	// Body, arms, legs.
	rect(16, 16, 24, 16, SWEATER);
	rect(20, 20, 8, 1, "#e9f0f6");
	rect(40, 16, 16, 16, SWEATER);
	rect(32, 48, 16, 16, SWEATER);
	rect(40, 31, 16, 1, SKIN);
	rect(32, 63, 16, 1, SKIN);
	rect(44, 16, 4, 4, SWEATER);
	rect(48, 16, 4, 4, SKIN);
	rect(36, 48, 4, 4, SWEATER);
	rect(40, 48, 4, 4, SKIN);
	rect(0, 16, 16, 16, PANTS);
	rect(16, 48, 16, 16, PANTS);
	rect(0, 29, 16, 3, BOOTS);
	rect(16, 61, 16, 3, BOOTS);
	rect(8, 16, 4, 4, BOOTS);
	rect(24, 48, 4, 4, BOOTS);
	// Beanie on the outer head layer.
	rect(40, 0, 8, 8, HAT);
	rect(32, 8, 32, 3, HAT);
	rect(32, 11, 32, 1, "#f6f9fc");
	rect(43, 1, 2, 2, "#f6f9fc");
	return c;
}
