import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {createMac} from "../integrations/mac.mjs";

function fixture(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"desktop-apps-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const root=path.join(dir,"Applications");
  fs.mkdirSync(root);
  const bundle=(name,identifier)=>{
    const app=path.join(root,name);
    fs.mkdirSync(path.join(app,"Contents"),{recursive:true});
    fs.writeFileSync(path.join(app,"Contents","Info.plist"),'<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>'+identifier+"</string></dict></plist>");
    return app;
  };
  const calls=[];
  const mac=createMac({roots:[path.join(dir,"missing"),root],launch:async file=>{calls.push(file)}});
  return {root,mac,calls,bundle};
}

test("Mac catalog exposes only detected names and IDs, prioritizing the newest verified nested version",{skip:process.platform!=="darwin"},async t=>{
  const {mac,calls,bundle}=fixture(t);
  const targets={
    affinity:bundle("Affinity.app","com.canva.affinity"),
    illustrator:bundle("Adobe Illustrator 2026/Adobe Illustrator.app","com.adobe.illustrator"),
    indesign:bundle("Adobe InDesign 2025/Adobe InDesign 2025.app","com.adobe.InDesign"),
    premiere:bundle("Adobe Premiere Pro 2025/Adobe Premiere Pro 2025.app","com.adobe.PremierePro.25"),
    aftereffects:bundle("Adobe After Effects 2026/Adobe After Effects 2026.app","com.adobe.AfterEffects"),
    resolve:bundle("DaVinci Resolve/DaVinci Resolve.app","com.blackmagic-design.DaVinciResolve"),
    blender:bundle("Blender.app","org.blenderfoundation.blender"),
    unity:bundle("Unity/Hub/Editor/6000.3.2f1/Unity.app","com.unity3d.UnityEditor5.x"),
    keynote:bundle("Keynote.app","com.apple.iWork.Keynote"),
  };
  bundle("Adobe Premiere Pro 2026/Adobe Premiere Pro 2026.app","unrelated.app");
  bundle("Adobe Premiere Pro 2024/Adobe Premiere Pro 2024.app","com.adobe.PremierePro.24");
  bundle("Unity Hub.app","com.unity3d.unityhub");
  bundle("Unity/Hub/Editor/2022.3.1f1/Unity.app","com.unity3d.UnityEditor5.x");
  const list=mac.list();
  assert.equal(list.length,9);
  assert.deepEqual(calls,[]);
  for (const app of list) {
    assert.deepEqual(Object.keys(app).sort(),["id","installed","label"]);
    assert.equal(app.installed,true,app.id);
    assert.ok(targets[app.id]);
    assert.equal(await mac.open(app.id),undefined);
    assert.equal(calls.at(-1),fs.realpathSync(targets[app.id]));
  }
});

test("Discovery and launch both reject invalid app metadata and links, including changes after discovery",{skip:process.platform!=="darwin"},async t=>{
  const {root,mac,calls,bundle}=fixture(t);
  const file=bundle("Keynote.app","com.apple.iWork.Keynote");
  const fake=bundle("../hidden.app","com.canva.affinity");
  fs.symlinkSync(fake,path.join(root,"Affinity.app"));
  const b=bundle("Blender.app","org.blenderfoundation.blender.test");
  fs.renameSync(path.join(b,"Contents","Info.plist"),path.join(b,"Contents","wrong.plist"));
  fs.symlinkSync(path.join(file,"Contents","Info.plist"),path.join(b,"Contents","Info.plist"));
  bundle("Adobe Premiere Pro.app","com.adobe.Photoshop");
  bundle("Arbitrary.app","com.adobe.AfterEffects");
  assert.deepEqual(mac.list().filter(a=>a.installed).map(a=>a.id),["keynote"]);
  bundle("Keynote.app","org.other.app");
  for(const id of ["keynote","blender","premiere","affinity","aftereffects"]) await assert.rejects(mac.open(id),{status:409});
  for(const id of ["../../hidden.app","photoshop","preview","pixelmator","__proto__",null]) await assert.rejects(mac.open(id),{status:404});
  assert.deepEqual(calls,[]);
});

test("Open failures do not expose local paths",{skip:process.platform!=="darwin"},async t=>{
  const {root,bundle}=fixture(t);
  bundle("Unity Hub.app","com.unity3d.unityhub");
  const mac=createMac({roots:[root],launch:async file=>{throw new Error(file)}});
  await assert.rejects(mac.open("unity"),e=>e.status===409 && e.safe && !e.message.includes(root));
});
