/******************************

脚本名称: NodeSeek（Loon 版）
功能: Cookie 捕获 + 每日签到
原 Egern 脚本作者: @Curtinp118 / @Nullwhy（v1.1.2）
Loon 适配: daqing18，由 Egern 模块 NodeSeek.yaml 转换
原模块: https://egern.pages.dev/modules/Nullwhy/Egern/Rewrite/NodeSeek.yaml

使用说明:
1. 插件里打开「Cookie 捕获」后，访问 NodeSeek 个人页保存请求头
2. 收到「Cookie 成功」通知后，关闭「Cookie 捕获」
3. 签到时间由插件参数「签到时间」（Cron 表达式）控制，默认每天 10:00
4. 「固定鸡腿」关=随机（默认），开=固定 5 鸡腿
5. 出口由插件 [Rule] 的 PROXY 策略决定：在插件页「代理指向的策略」里
   把 PROXY 选到住宅/家宽策略组，捕获与签到同出口，避免 Cloudflare 风控

说明: Egern 版用 ctx.env / ctx.storage / ctx.http，Loon 没有这套 API，
本脚本改用 Loon 的 $argument / $persistentStore / $httpClient / $notification，
签到接口、请求头字段和通知文案与原版保持一致。

*******************************/

const SCRIPT_NAME = "NodeSeek🎉";
const STORE_KEY = "nodeseek_headers";
const ATTEND_BASE = "https://www.nodeseek.com/api/attendance";

// 捕获时按此列表挑字段；签到时用同表默认值补全（与原版一致）
const DEFAULT_HEADERS = {
  Connection: "keep-alive",
  "Accept-Encoding": "gzip, deflate, br",
  Priority: "u=3, i",
  "Content-Type": "text/plain;charset=UTF-8",
  Origin: "https://www.nodeseek.com",
  "refract-sign": "",
  "User-Agent": "Mozilla/5.0",
  "refract-key": "",
  "Sec-Fetch-Mode": "cors",
  "Sec-Fetch-Site": "same-origin",
  "Sec-Fetch-Dest": "empty",
  "sec-ch-ua": "",
  "sec-ch-ua-mobile": "?1",
  "sec-ch-ua-platform": "\"iOS\"",
  Cookie: "",
  Host: "www.nodeseek.com",
  Referer: "https://www.nodeseek.com/",
  "Accept-Language": "zh-CN,zh-Hans;q=0.9",
  Accept: "*/*"
};

const HEADER_KEYS = Object.keys(DEFAULT_HEADERS);

function log(msg) {
  console.log("[" + SCRIPT_NAME + "] " + msg);
}

function notify(subtitle, body) {
  log(subtitle + ": " + body);
  if (typeof $notification !== "undefined" && $notification.post) {
    $notification.post(SCRIPT_NAME, subtitle, body);
  }
}

// $argument 是插件参数对象，switch 传进来是 Boolean；也兼容字符串写法
function argTrue(args, key) {
  if (!args || args[key] == null || String(args[key]).trim() === "") return false;
  if (args[key] === true) return true;
  return ["1", "true", "yes", "on"].indexOf(String(args[key]).trim().toLowerCase()) !== -1;
}

function headerValue(src, key) {
  if (!src) return "";
  if (src[key]) return src[key];
  const lower = key.toLowerCase();
  for (const k in src) {
    if (k.toLowerCase() === lower) return src[k] || "";
  }
  return "";
}

function pickHeaders(src) {
  const saved = {};
  for (let i = 0; i < HEADER_KEYS.length; i++) {
    const key = HEADER_KEYS[i];
    const value = headerValue(src || {}, key);
    if (value) saved[key] = value;
  }
  return saved;
}

function buildAttendHeaders(saved) {
  // 请求头全小写 + 签到请求 alpn h2：学 Sliverkiss 的 Loon 版，
  // HTTP/2 模式更像浏览器，避免 Cloudflare 按 HTTP/1.1 脚本指纹挑战
  const headers = {};
  for (let i = 0; i < HEADER_KEYS.length; i++) {
    const key = HEADER_KEYS[i];
    const value = (saved && saved[key]) || DEFAULT_HEADERS[key];
    if (value) headers[key.toLowerCase()] = value;
  }
  return headers;
}

// 关=随机 random=true；开=固定 random=false
function attendUrl(args) {
  const fixed = argTrue(args, "FIXED_LEGS");
  return ATTEND_BASE + "?random=" + (fixed ? "false" : "true");
}

function captureHeaders(args) {
  if (!argTrue(args, "ENABLE_CAPTURE")) {
    log("Cookie 开关已关闭，跳过");
    $done({});
    return;
  }

  const saved = pickHeaders((typeof $request !== "undefined" && $request.headers) || {});

  if (!saved.Cookie) {
    notify("Cookie 失败", "未获取到 Cookie，请确认已登录并访问个人页面");
    $done({});
    return;
  }

  const ok = $persistentStore.write(JSON.stringify(saved), STORE_KEY);
  if (!ok) {
    notify("Cookie 失败", "请求头保存失败");
    $done({});
    return;
  }

  log("请求头已保存，共 " + Object.keys(saved).length + " 个字段");
  notify("Cookie 成功", "请求头已保存，请关闭插件「Cookie 捕获」开关");
  $done({});
}

function doCheckIn(args) {
  const fixed = argTrue(args, "FIXED_LEGS");
  const url = attendUrl(args);
  log("开始执行签到任务（" + (fixed ? "固定鸡腿" : "随机鸡腿") + "）");

  const raw = $persistentStore.read(STORE_KEY);
  if (!raw) {
    notify("缺少请求头", "请先打开 Cookie 捕获并访问个人页面");
    $done();
    return;
  }

  let saved;
  try {
    saved = JSON.parse(raw);
  } catch (e) {
    notify("数据异常", "请重新打开 Cookie 捕获并访问个人页面");
    $done();
    return;
  }

  if (!saved.Cookie) {
    notify("缺少请求头", "保存的请求头里没有 Cookie，请重新捕获");
    $done();
    return;
  }

  // 出口跟随插件 [Rule] 的 PROXY 策略（插件页「代理指向的策略」里选）
  $httpClient.post(
    {
      url: url,
      headers: buildAttendHeaders(saved),
      body: "",
      timeout: 10000,
      alpn: "h2"
    },
    function (error, response, data) {
      if (error) {
        notify("网络错误", "请检查网络连接");
        log(String(error));
        $done();
        return;
      }

      const status = response ? response.status : 0;
      let message = "";
      try {
        const parsed = JSON.parse(data || "") || {};
        message = parsed.message || parsed.msg || "";
      } catch (e) {}

      const modeTag = fixed ? "固定" : "随机";
      if (status === 403) {
        notify("被风控", message || "403，稍后重试");
      } else if (status === 500) {
        notify("服务器错误", message || "500");
      } else if (status >= 200 && status < 300) {
        notify("签到成功（" + modeTag + "）", message || "签到完成");
      } else {
        notify("请求异常", message ? "HTTP " + status + "：" + message : "HTTP " + status);
      }
      $done();
    }
  );
}

(function main() {
  const args = typeof $argument !== "undefined" && $argument && typeof $argument === "object" ? $argument : {};

  // http-response 触发时有 $request，走 Cookie 捕获；cron 触发时没有，走签到
  if (typeof $request !== "undefined" && $request && $request.url) {
    captureHeaders(args);
    return;
  }

  doCheckIn(args);
})();
