import { parseDateAndDay, extractDetectedEmail, parseLocaleNumber, parseMoney } from "./common.js";

export function parseBalance(snapshot, source) {
  const body = (snapshot.bodyText || "").normalize("NFKC")
    .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g,"")
    .replace(/(?:^|\n)\s*(?:info(?:_outline)?|help(?:_outline)?|account_balance_wallet|expand_more)\s*(?=\n)/gi,"\n");
  const parts = [];
  let notice;
  let pool = null;
  if (source === "colab") {
    const label = body.match(/(?:available compute units|compute units (?:remaining|available)|compute unit balance|剩余计算单元|可用计算单元|计算单元余额)[\s:：]*([\d,.]+)/i);
    const value = body.match(/([\d,.]+)\s*(?:compute units (?:remaining|available)|个?计算单元可用)/i);
    const current = body.match(/(?:您?目前有|您?当前有|you currently have)\s*([\d,.]+)\s*(?:个?\s*计算单元|compute units)/i);
    const remainingValue = parseLocaleNumber((current || value || label)?.[1]);
    if (remainingValue != null) pool = {poolKey:"colab_cu", category:"colab", name:"Colab 计算单元", unit:"CU", remainingValue};
    for (const line of body.split(/\r?\n/)) {
      const m = line.match(/([\d,.]+)\s*(?:compute units? expire(?:s)?(?: on)?|个?计算单元将?于)\s*(\d{4})[-年/](\d{1,2})[-月/](\d{1,2})/i);
      if (!m) continue;
      const count = parseLocaleNumber(m[1]);
      const day = new Date(+m[2], +m[3]-1, +m[4]);
      if (count == null || day.getFullYear() !== +m[2] || day.getMonth() !== +m[3]-1 || day.getDate() !== +m[4]) continue;
      const key = "colab_expiry_" + m[2]+m[3].padStart(2,"0")+m[4].padStart(2,"0");
      if (!parts.some(p=>p.poolKey===key)) parts.push({poolKey:key,category:"colab",name:"其中 "+m[3]+"/"+m[4]+" 到期",
        mode:"numeric",unit:"CU",remainingValue:count,layer:"core",resetType:"manual",nextResetAt:day.toISOString()});
    }
  } else if (source === "developer") {
    const card = body.match(/(?:Google Cloud credits|Google Cloud 赠金|Google Cloud 抵用金)[\s\S]{0,160}/i)?.[0] || "";
    // Eligible GCP grants are separate from the AI Studio prepaid wallet.
    const cards = body.split(/(?=每月\s*(?:US)?\$\s*\d+.{0,30}Cloud 赠金|\$\d+\s+monthly.{0,30}Cloud credits)/i);
    for (const section of cards) {
      const grant = section.match(/(?:每月\s*((?:US)?\$\s*[\d,.]+).{0,30}Cloud 赠金|(\$[\d,.]+)\s+monthly.{0,30}Cloud credits)/i);
      if (!grant) continue;
      const details = section.slice(grant.index, grant.index + 550);
      const dateText = details.match(/(?:到期时间|到期日|expires?(?: on)?|expiration date)[:：\s]*([^\n\r]+)/i);
      const remainder = details.match(/(?:剩余赠金|remaining credits?|credits? remaining)[:：\s]*((?:US)?\$\s*[\d,.]+)/i);
      const end = dateText && parseDateAndDay(dateText[1]).iso;
      const amount = remainder && parseMoney(remainder[1]);
      const total = parseMoney(grant[1] || grant[2]);
      if (!end || !amount || !total || amount.amount > total.amount) continue;
      const date = new Date(end);
      const day = [date.getFullYear(),date.getMonth()+1,date.getDate()].map(n=>String(n).padStart(2,"0")).join("");
      parts.push({poolKey:"cloud_grant_"+day+"_usd", category:"cloud_credit", layer:"core",
        name:"开发者赠金 · "+(date.getMonth()+1)+"/"+date.getDate()+" 到期", mode:"numeric", unit:"USD",
        totalValue:total.amount, remainingValue:amount.amount, resetType:"manual",nextResetAt:end,quickStep:1});
      notice = "claimed";
    }
    if (/claim now|立即领取|立即申领/i.test(card)) notice = "claim_required";
    else if (/applied to billing account|已应用到结算账号/i.test(card)) notice = "claimed";
  } else {
    if (/purchase prepaid credits to activate|购买预付费额度以激活/i.test(body)) notice = "prepay_required";
    const match = body.match(/(?:prepa(?:y|id)(?: credits?)? balance|预付(?:费|款)余额)[\s:：]*((?:USD|CNY|US\$|\$|¥|￥)\s*[\d,.]+)/i);
    // AI Studio may render a summary button and material icon names between amount and plan.
    const wallet = body.match(/(?:赠金余额|可用余额|credit balance)[^$¥￥\d]{0,80}?((?:US\$|USD|\$|¥|￥)\s*\d[\d,]*(?:\.\d+)?)((?:(?!充值|已消费|结算账号层级上限|账单上限|[\d$¥￥])[\s\S]){0,160})(?:预付费|prepay)/i);
    const prepaid = /预付费|\bprepay\b/i.test(body);
    const label = prepaid && body.match(/(?:赠金余额|credit balance|credits balance)\s*[:：]?\s*((?:US\s*\$|USD|\$|¥|￥)\s*\d[\d,]*(?:\.\d+)?)/i);
    const field = label || wallet || match;
    const money = field && parseMoney(field[1]);
    if (money) pool = {poolKey:"api_prepaid", category:"cloud_credit", name:"API 预付余额", unit:money.currency, remainingValue:money.amount};
  }
  return { source, detectedEmail:extractDetectedEmail(snapshot,source), matched:!!pool || !!notice || !!parts.length, account:{}, notice,
    pools:pool ? [{...pool, mode:"numeric", layer:"core", resetType:"manual", quickStep:1}, ...parts] : parts,
    summary:pool ? pool.name + " · " + pool.remainingValue : parts.length ? "已读取分批余额" : "页面暂未提供可识别的余额", warnings:[] };
}

export function parseImageUsage(snapshot) {
  if (!/\/usage(?:[/?#]|$)/.test(snapshot.url)) return null;
  const m = (snapshot.bodyText || "").match(/(Nano Banana(?:\s+\d+)?|图片生成|Image generation)[ \t:：]*(?:剩余\s*(\d+)\s*次|(\d+)\s*(?:images? )?(?:left|remaining))/i);
  return m ? {poolKey:"nano_banana", name:m[1], category:"daily_feature", layer:"core", mode:"numeric",
    remainingValue:Number(m[2] ?? m[3]), unit:"次", quickStep:1, resetType:"manual"} : null;
}
