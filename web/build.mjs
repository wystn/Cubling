// Bundle to one classic script and copy static files into a clean dist folder.
import * as esbuild from "esbuild";
import { cpSync, rmSync } from "node:fs";

rmSync("dist", { recursive: true, force: true });
cpSync("static", "dist", { recursive: true });
await esbuild.build({
	entryPoints: ["src/main.ts"],
	bundle: true,
	format: "iife",
	target: "chrome120",
	minify: true,
	legalComments: "eof",
	outfile: "dist/main.js",
});
