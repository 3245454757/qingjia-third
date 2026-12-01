/* qj-nav.js —— 请假系统统一返回链路（唯一的返回逻辑）
 *
 * 用法（放在 </head> 前）：
 *   普通页：<script src="qj-nav.js" data-parent="上一级页面.html"></script>
 *   顶层页：<script src="qj-nav.js" data-root="1"></script>
 *
 * 约定：
 *   1) 页面加载时先 replaceState 清掉残留历史状态，再 pushState 压一个“哨兵”，
 *      保证系统返回键/返回手势一次只退一级，且退到固定上一级（不依赖历史深度）。
 *   2) 普通页 popstate → location.replace(上一级)，jumping 防重复。
 *   3) 顶层页第一次返回：只提示「再按一次退出」，并把哨兵延后 EXIT_WINDOW 再垫回
 *      （历史深度立刻 -1）；EXIT_WINDOW 内第二次返回：取消垫回并放行原生返回（壳层 finish=退出 App）；
 *      超过 EXIT_WINDOW 才再按：重新走“第一次”逻辑。
 *   4) 页面返回箭头统一调用 window.qjBack()（a 标签 href 保留兜底）。
 *   5) 用 window.qjReplace(url) 做“抹掉当前页”的跳转：当前在哨兵条目上时先 history.back()
 *      回到本页真实条目再 location.replace，当前页从历史里彻底消失（登录、登出都用它）。
 */
(function () {
  'use strict';

  /* ---------- 0) 登录态不保留：冷启动清凭证 + 受保护页强制登录（必须最先执行） ---------- */
  var OPEN_PAGES = ['login.html', 'register.html', 'tutorials.html', 'need-apk.html', 'waiting.html', 'index.html', '404.html'];
  var here = '';
  try { here = (location.pathname.split('/').pop() || 'index.html').toLowerCase(); } catch (e) { here = ''; }
  var isOpenPage = OPEN_PAGES.indexOf(here) > -1;

  // 冷启动（新 WebView 会话/新标签页）清登录态：App 切前后台、页内跳转、F5 刷新都不触发
  try {
    if (!sessionStorage.getItem('qjAlive')) {
      sessionStorage.setItem('qjAlive', '1');
      localStorage.removeItem('leave_user');
      localStorage.removeItem('leave_token');
      localStorage.removeItem('leaveConfig');
    }
  } catch (e) { }

  // 受保护页没登录 → 直接去登录页（不压哨兵、不跑后面的返回逻辑）
  if (!isOpenPage) {
    var hasUser = false;
    try { hasUser = !!localStorage.getItem('leave_user'); } catch (e) { hasUser = false; }
    if (!hasUser) {
      location.replace('login.html');
      return;
    }
  }

  function pickScript() {
    if (document.currentScript) return document.currentScript;
    var list = document.getElementsByTagName('script');
    for (var i = list.length - 1; i >= 0; i--) {
      var src = list[i].getAttribute('src') || '';
      if (src.indexOf('qj-nav.js') > -1) return list[i];
    }
    return null;
  }

  var script = pickScript();
  var parent = script ? (script.getAttribute('data-parent') || '') : '';
  var isRoot = !!(script && script.getAttribute('data-root'));
  var EXIT_WINDOW = 2000; // 顶层页“再按一次退出”的间隔

  var jumping = false;      // 普通页防重复跳转
  var lastExitAt = 0;       // 顶层页上次提示时间
  var toastTimer = null;
  var sentinelTimer = null; // 顶层页待垫回哨兵的定时器
  var pending = null;       // qjReplace 待执行的目标

  // 统一历史栈：清残留 + 压哨兵
  try { history.replaceState({ qjNav: 'base' }, '', location.href); } catch (e) { }
  try { history.pushState({ qjNav: 'sentinel' }, '', location.href); } catch (e) { }

  function pushSentinel() {
    try { history.pushState({ qjNav: 'sentinel' }, '', location.href); } catch (e) { }
  }

  function clearSentinelTimer() {
    if (sentinelTimer) { clearTimeout(sentinelTimer); sentinelTimer = null; }
  }

  // 延后垫回哨兵：不立刻压栈，保证这次返回真的让历史深度 -1
  function scheduleSentinel() {
    clearSentinelTimer();
    sentinelTimer = setTimeout(function () {
      sentinelTimer = null;
      pushSentinel();
    }, EXIT_WINDOW);
  }

  // 轻提示（自建，不引入任何依赖）
  function toast(msg) {
    if (!document.body) return;
    var el = document.getElementById('qj-nav-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'qj-nav-toast';
      el.style.cssText = 'position:fixed;left:50%;bottom:72px;transform:translateX(-50%);' +
        'background:rgba(0,0,0,.72);color:#fff;font-size:14px;line-height:1;' +
        'padding:11px 18px;border-radius:20px;z-index:2147483600;white-space:nowrap;' +
        'pointer-events:none;opacity:0;transition:opacity .18s;';
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.style.opacity = '1';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.style.opacity = '0'; }, 1500);
  }

  // 返回固定上一级
  function goUp() {
    if (jumping) return;
    if (!parent) {
      try { history.back(); } catch (e) { }
      return;
    }
    jumping = true;
    location.replace(parent);
    setTimeout(function () { jumping = false; }, 1500); // 兜底：导航被拦下时允许再次触发
  }

  // popstate 第一步：qjReplace 的待执行目标
  function runPending() {
    if (!pending) return false;
    var url = pending;
    pending = null;
    location.replace(url);
    return true;
  }

  window.addEventListener('popstate', function () {
    if (runPending()) return;

    if (isRoot) {
      var now = Date.now();
      if (lastExitAt && now - lastExitAt < EXIT_WINDOW) {
        lastExitAt = 0;
        clearSentinelTimer();   // 取消待垫回的哨兵，放行原生返回（壳层 canGoBack=false → finish）
        return;
      }
      lastExitAt = now;
      toast('再按一次退出');
      scheduleSentinel();       // 延后垫回，不占掉这次返回
      return;
    }

    goUp();
  });

  // 返回箭头统一入口
  window.qjBack = function () {
    goUp();
  };

  // 抹掉当前页的跳转（登录成功、登出时用）
  window.qjReplace = function (url) {
    if (!url) return;
    var onSentinel = false;
    try { onSentinel = !!(history.state && history.state.qjNav === 'sentinel'); } catch (e) { }
    if (!onSentinel) {
      location.replace(url);
      return;
    }
    pending = url;
    try {
      history.back();
    } catch (e) {
      pending = null;
      location.replace(url);
      return;
    }
    // 兜底：回退没触发 popstate（无更早条目等）时直接替换
    setTimeout(function () {
      if (pending === url) {
        pending = null;
        location.replace(url);
      }
    }, 400);
  };
})();