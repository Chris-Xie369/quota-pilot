import { expect, it } from "vitest";
import { probeCommand, summarizeProbes } from "../agy-probe";

it("runs the Linux CLI in the named distribution, never falling back to Windows", () => {
  expect(probeCommand({wsl:"QuotaPilot-B"}, "usage")).toEqual({
    file:"wsl.exe", args:["--distribution","QuotaPilot-B","--cd","~","--exec","agy","usage","--json"]
  });
  expect(probeCommand({local:"C:/apps/agy.exe"}, "identity")).toEqual({
    file:"C:/apps/agy.exe",args:["login","--status"]
  });
  for (const wsl of ["","--help","bad name","bad;cmd"]) {
    expect(()=>probeCommand({wsl},"identity")).toThrow();
  }
});

it("reports partial and duplicate results without counting them as independent",()=>{
  expect(summarizeProbes(["aaa","bbb","ccc"])).toEqual({distinct:3,complete:true});
  expect(summarizeProbes(["aaa","aaa","ccc"])).toEqual({distinct:2,complete:false});
  expect(summarizeProbes(["aaa",null,"ccc"])).toEqual({distinct:2,complete:false});
  expect(summarizeProbes([]).complete).toBe(false);
});
