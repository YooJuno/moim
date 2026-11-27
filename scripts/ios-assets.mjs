#!/usr/bin/env node
// Render the existing code-based brand into the raster sizes used by Xcode.
import {chromium} from '@playwright/test';
import {writeFileSync} from 'node:fs';
const browser=await chromium.launch({channel:'chrome'});
try{
 const page=await browser.newPage({viewport:{width:1024,height:1024},deviceScaleFactor:1});
 await page.setContent(`<style>*{box-sizing:border-box}body{margin:0;background:#246bfd;width:1024px;height:1024px;display:grid;place-items:center}.mark{width:560px;height:560px;display:grid;grid-template-columns:1fr 1fr;gap:110px}.mark i{border-radius:50%;background:#fff}</style><div class="mark"><i></i><i></i><i></i><i></i></div>`);
 await page.screenshot({path:'ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png'});
 await page.setViewportSize({width:2732,height:2732});await page.setContent(`<style>body{margin:0;width:2732px;height:2732px;display:grid;place-items:center;background:#f7f8fa}.logo{display:flex;align-items:center;gap:22px;color:#242a34;font:700 100px -apple-system,BlinkMacSystemFont,sans-serif;letter-spacing:-6px}.mark{width:96px;height:96px;border-radius:29px;background:#246bfd;display:grid;grid-template-columns:1fr 1fr;gap:12px;padding:22px}.mark i{background:#fff;border-radius:50%}.period{color:#246bfd}</style><div class="logo"><span class="mark"><i></i><i></i><i></i><i></i></span><span>moim<span class="period">.</span></span></div>`);
 const splash=await page.screenshot();for(const name of ['splash-2732x2732.png','splash-2732x2732-1.png','splash-2732x2732-2.png'])writeFileSync(`ios/App/App/Assets.xcassets/Splash.imageset/${name}`,splash);
 console.log('Generated the moim app icon and launch images.');
}finally{await browser.close();}
