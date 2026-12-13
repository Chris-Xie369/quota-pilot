import {expect,it} from "vitest";
import { refreshTargets, observedSlot } from "../../../../extension/profile-refresh.js";

it("refreshes known Gemini web profiles separately without probing unknown accounts",()=>{
  const slot = observedSlot("https://gemini.google.com/u/2/app",["Google Account: B (b@x.org)"]);
  expect(slot).toEqual({slot:"2",email:"b@x.org"});
  expect(observedSlot("https://gemini.google.com/u/3/app",["invite: a@x.org"])).toBeNull();
  expect(observedSlot("https://gemini.google.com/u/3/app",["Google Account: a@x.org","Google Account: b@x.org"])).toBeNull();
  const targets=refreshTargets({"2":"b@x.org","invalid":"a@x.org"});
  expect(targets.filter(t=>t.key==="gemini_web").map(t=>t.slot)).toEqual(["","2"]);
  expect(targets.some(t=>t.key==="ai_studio"&&t.slot==="2")).toBe(true);
  expect(targets.some(t=>t.key==="cloud_billing"&&t.slot==="2")).toBe(true);
});
