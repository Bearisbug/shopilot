// 在本机 Chrome 里渲染：只开一个浏览器，一张张拍，拍完就关
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright-core";

const FONTS = "https://fonts.googleapis.com/css2?family=Inter:wght@600&family=Noto+Sans+Thai:wght@600&display=block";

/** 逐张渲染，每拍好一张就交给 done(png, 第几张) */
export async function shoot(jobs, done) {
  const entry = fileURLToPath(new URL("scene.js", import.meta.url));
  const { outputFiles } = await build({ entryPoints: [entry], bundle: true, format: "iife", write: false });
  const browser = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
  try {
    const page = await browser.newPage();
    await page.addStyleTag({ url: FONTS });
    await page.addScriptTag({ content: outputFiles[0].text });
    for (const [i, job] of jobs.entries()) {
      const url = await page.evaluate((j) => window.shoot(j), job);
      done(Buffer.from(url.split(",")[1], "base64"), i);
    }
  } finally {
    await browser.close();
  }
}
