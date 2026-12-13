import { afterEach, expect, it, vi } from "vitest";
import { readPrepayLabel } from "../../../../extension/prepay-frame.js";
afterEach(()=>vi.unstubAllGlobals());
it("accepts only a direct AI Studio embedded balance, without payment or history text",()=>{
  vi.stubGlobal("location",{ origin:"https://payments.google.com", pathname:"/payments/u/0/embedded_landing_page", ancestorOrigins:["https://aistudio.google.com"] });
  vi.stubGlobal("document",{body:{innerText:"赠金余额\nUS$5.00\n查看抵用金摘要\n预付费\n已充值 US$30"}});
  expect(readPrepayLabel()).toBe("Prepay balance: US$5.00");
  vi.stubGlobal("location",{...location,ancestorOrigins:["https://other.example.org"]});
  expect(readPrepayLabel()).toBeNull();
  vi.stubGlobal("location",{...location,ancestorOrigins:["https://aistudio.google.com"],pathname:"/payments/u/0/settings"});
  expect(readPrepayLabel()).toBeNull();
});
