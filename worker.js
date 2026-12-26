// ==================== CF‑Workers‑SUB‑Group 多分组订阅方案【修复版｜新增分组直接编辑｜消除保存刷新｜403页面安全优化】 ====================
let adminSecret = 'fallback-admin';
let FileName = 'CF-Workers-SUB-Group';
let SUBUpdateTime = 6; // Profile‑Update‑Interval 单位：小时
let subConverter = "";
let subConfig = "https://raw.githubusercontent.com/cmliu/ACL4SSR/main/Clash/config/ACL4SSR_Online_MultiCountry.ini";
const KV_STORE_KEY = "SUB_GROUP_DATA";
const FETCH_TIMEOUT = 2000;
const CSRF_KEY = "CSRF_TOKEN";

export default {
	async fetch(request, env) {
		const userAgentHeader = request.headers.get('User-Agent');
		const userAgent = userAgentHeader ? userAgentHeader.toLowerCase() : "null";
		const urlObj = new URL(request.url);

		const rawAdminToken = (env.ADMIN_TOKEN === undefined || env.ADMIN_TOKEN === null) ? "" : String(env.ADMIN_TOKEN);
		adminSecret = rawAdminToken.trim() || 'fallback-admin';
		subConverter = env.SUBAPI || subConverter;
		SUBUpdateTime = Number(env.SUBUPTIME ?? SUBUpdateTime);
		subConfig = env.SUBCONFIG || subConfig;
		FileName = env.SUBNAME || FileName;

		let storeData;
		try {
			const kvRaw = await env.KV.get(KV_STORE_KEY);
			if (!kvRaw) {
				storeData = { groups: [], subBindList: [] };
				await env.KV.put(KV_STORE_KEY, JSON.stringify(storeData));
			} else {
				storeData = JSON.parse(kvRaw);
				if (!Array.isArray(storeData.groups)) storeData.groups = [];
				if (!Array.isArray(storeData.subBindList)) storeData.subBindList = [];
				for (const item of storeData.subBindList) {
					if (typeof item.name === "undefined") item.name = "";
					if (!Array.isArray(item.bindGroupIds)) item.bindGroupIds = [];
				}
			}
		} catch (err) {
			return new Response(JSON.stringify({ error: "KV read error" }), { status: 500, headers: { "content-type": "application/json;charset=utf-8" } });
		}

		const { groups, subBindList } = storeData;
		const adminPath = "/" + adminSecret;
		const isAdminRoute = urlObj.pathname === adminPath ||
			urlObj.pathname === adminPath + "/" ||
			urlObj.pathname === adminPath.replace(/\/+$/, "");

		if (request.method === "GET" && urlObj.searchParams.has("diag") && !urlObj.searchParams.has("token")) {
			const diagInfo = {
				host: urlObj.host,
				adminTokenFromEnv: rawAdminToken.trim().length > 0,
				adminTokenLength: adminSecret.length,
				adminTokenHadWhitespace: rawAdminToken.length > 0 && rawAdminToken !== rawAdminToken.trim(),
				adminPathHit: isAdminRoute,
				kvReady: true,
				groups: groups.length,
				subscriptions: subBindList.length
			};
			return new Response(JSON.stringify(diagInfo, null, 2), {
				headers: { "Content-Type": "application/json;charset=utf-8" }
			});
		}

		if (isAdminRoute) {
			if (request.method === "POST") {
				try {
					const postBody = await request.text();
					const reqData = JSON.parse(postBody);
					const clientCsrf = reqData._csrf || "";
					const serverCsrf = await env.KV.get(CSRF_KEY) || "";
					if (clientCsrf !== serverCsrf || !serverCsrf) {
						return new Response(JSON.stringify({ code: -9, msg: "csrf invalid, refresh admin page" }), {
							headers: { "Content-Type": "application/json;charset=utf-8" }
						});
					}
					const safeStr = (s, max = 100) => String((s || "")).trim().slice(0, max);
					let createdGroup = null;
					const sanitizeGids = (gidList) => {
						if (!Array.isArray(gidList)) return [];
						return gidList.filter(gid => storeData.groups.some(g => g.id === gid));
					};

					switch (reqData.action) {
						case "addGroup":
							createdGroup = {
								id: "group_" + Date.now(),
								name: safeStr(reqData.name || "新分组"),
								nodes: []
							};
							storeData.groups.unshift(createdGroup);
							break;
						case "updateGroupName": {
							const g = storeData.groups.find(item => item.id === reqData.gid);
							if (g) g.name = safeStr(reqData.name);
							break;
						}
						case "updateGroupNodes": {
							const g = storeData.groups.find(item => item.id === reqData.gid);
							if (g) g.nodes = decodeNodeInputList(Array.isArray(reqData.nodes) ? reqData.nodes : []);
							break;
						}
						case "delGroup": {
							storeData.groups = storeData.groups.filter(item => item.id !== reqData.gid);
							for (const bind of storeData.subBindList) {
								bind.bindGroupIds = bind.bindGroupIds.filter(gid => gid !== reqData.gid);
							}
							storeData.subBindList = storeData.subBindList.filter(bind => bind.bindGroupIds.length > 0);
							break;
						}
						case "createSubBind": {
							const bindGids = sanitizeGids(reqData.bindGids);
							if (bindGids.length === 0) {
								return new Response(JSON.stringify({ code: -2, msg: "at least one group required" }), {
									headers: { "Content-Type": "application/json;charset=utf-8" }
								});
							}
							const newSubTok = generateRandomToken(24);
							storeData.subBindList.unshift({
								token: newSubTok,
								bindGroupIds: bindGids,
								name: safeStr(reqData.subName)
							});
							break;
						}
						case "updateSubBind": {
							const bind = storeData.subBindList.find(item => item.token === reqData.token);
							if (!bind) {
								return new Response(JSON.stringify({ code: -1, msg: "subscription not found" }), {
									headers: { "Content-Type": "application/json;charset=utf-8" }
								});
							}
							const bindGids = sanitizeGids(reqData.bindGids);
							if (bindGids.length === 0) {
								return new Response(JSON.stringify({ code: -2, msg: "at least one group required" }), {
									headers: { "Content-Type": "application/json;charset=utf-8" }
								});
							}
							bind.name = safeStr(reqData.subName);
							bind.bindGroupIds = bindGids;
							break;
						}
						case "delSubBind":
							storeData.subBindList = storeData.subBindList.filter(bind => bind.token !== reqData.token);
							break;
					}
					await env.KV.put(KV_STORE_KEY, JSON.stringify(storeData));
					return new Response(JSON.stringify(createdGroup ? { code: 0, group: createdGroup } : { code: 0 }), {
						headers: { "Content-Type": "application/json;charset=utf-8" }
					});
				} catch (err) {
					console.error(err);
					return new Response(JSON.stringify({ code: -1, msg: String(err.message) }), {
						headers: { "Content-Type": "application/json;charset=utf-8" }
					});
				}
			}

			if (userAgent.indexOf('mozilla') !== -1 && urlObj.search === "") {
				const csrfToken = generateRandomToken(32);
				await env.KV.put(CSRF_KEY, csrfToken, { expirationTtl: 86400 });
				return await renderAdminPanel(request, env, groups, subBindList, urlObj, csrfToken);
			}

			if (env.URL302) return Response.redirect(env.URL302, 302);
			if (env.URL) return await proxyURL(env.URL, urlObj);
			return new Response(await nginxDenied(), { status: 200, headers: { 'Content-Type': 'text/html; charset=UTF-8' } });
		}

		const subTokenParam = urlObj.searchParams.get('token');
		let matchedBind = null;
		if (subTokenParam) {
			matchedBind = subBindList.find(bind => bind.token === subTokenParam);
		}
		if (!matchedBind) {
			if (env.URL302) return Response.redirect(env.URL302, 302);
			if (env.URL) return await proxyURL(env.URL, urlObj);
			if (userAgent.indexOf('mozilla') !== -1 && !subTokenParam) {
				return new Response(noAccessHtml(urlObj), {
					status: 403,
					headers: { 'Content-Type': 'text/html; charset=UTF-8' }
				});
			}
			return new Response("Access Denied: Valid subscription token required", { status: 403 });
		}

		let allNodeText = "";
		for (const gid of matchedBind.bindGroupIds) {
			const g = groups.find(item => item.id === gid);
			if (g && Array.isArray(g.nodes)) {
				const prefixedNodes = g.nodes.map(n => prefixNodeName(g.name, n));
				allNodeText += prefixedNodes.join('\n') + '\n';
			}
		}

		const groupList = await ADD(allNodeText);
		const mergeList = [...groupList].filter(v => v && v.trim());
		let subUrls = [];
		let localNodes = [];
		for (const item of mergeList) {
			const trimItem = item.trim();
			if (trimItem.toLowerCase().startsWith('http')) {
				subUrls.push(trimItem);
			} else {
				localNodes.push(trimItem);
			}
		}

		let remoteContent = "";
		if (subUrls.length > 0) {
			const subResult = await getSUB(subUrls, request, "v2rayn", userAgentHeader);
			remoteContent = subResult[0].join('\n');
		}
		const finalRaw = localNodes.join('\n') + '\n' + remoteContent;
		const uniqueSet = [...new Set(finalRaw.split('\n'))].join('\n');

		let base64Data;
		try {
			base64Data = btoa(unescape(encodeURIComponent(uniqueSet)));
		} catch (e) {
			base64Data = encodeBase64(uniqueSet);
		}

		const headers = {
			"content-type": "text/plain; charset=utf-8",
			"Profile-Update-Interval": String(SUBUpdateTime),
			"Profile-web-page-url": urlObj.origin
		};
		return new Response(base64Data, { headers });
	}
};

function generateRandomToken(len = 24) {
	const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
	const array = new Uint8Array(len);
	crypto.getRandomValues(array);
	let res = "";
	for (let i = 0; i < len; i++) {
		res += chars[array[i] % chars.length];
	}
	return res;
}

function escapeHtml(str) {
	return String(str === null || str === undefined ? "" : str)
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&#39;");
}

async function ADD(envadd) {
	let addtext = envadd.replace(/[	"\r\n]+/g, '\n').replace(/\n+/g, '\n');
	if (addtext.charAt(0) === '\n') addtext = addtext.slice(1);
	if (addtext.length > 0 && addtext.charAt(addtext.length - 1) === '\n') addtext = addtext.slice(0, -1);
	return addtext.split('\n');
}

function nginxDenied() {
	return '<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Access Denied</title></head><body><h1>403 Access Denied</h1><p>Invalid admin access</p></body></html>';
}

// 【优化】移除密钥长度、diag入口等安全敏感输出，仅保留访问指引
function noAccessHtml(urlObj) {
	const html = '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8">' +
		'<meta name="viewport" content="width=device-width, initial-scale=1.0">' +
		'<title>403 路径未匹配</title><style>' +
		'body{font-family:"Microsoft Yahei",Arial,sans-serif;background:#fff;color:#333;padding:28px;line-height:1.8;}' +
		'.box{max-width:720px;margin:0 auto;border:1px solid #ddd;padding:22px;background:#fafafa;}' +
		'h1{font-size:20px;margin-bottom:12px;}code{background:#eee;padding:2px 6px;font-family:monospace;}' +
		'.grey{color:#777;font-size:14px;}' +
		'ul{margin:10px 0 0 20px;}li{margin:6px 0;}' +
		'</style></head><body><div class="box">' +
		'<h1>403 路径未匹配</h1>' +
		'<p>这个地址既不是有效的订阅链接，也不是管理面板入口。</p>' +
		'<p class="grey">订阅链接需要带 <code>?token=xxxx</code>；管理面板需要访问 <code>/&lt;ADMIN_TOKEN&gt;</code>。</p>' +
		'<p class="grey">当前域名：<code>' + escapeHtml(urlObj.host) + '</code></p>' +
		'<p class="grey">后台路径为 <code>/&lt;你的 ADMIN_TOKEN&gt;</code>。</p>' +
		'<p class="grey">如果你刚改过域名：确认 Workers 的「自定义域名 / 路由」已经包含这个域名，并且改完环境变量后重新 Deploy 过。</p>' +
		'</div></body></html>';
	return html;
}

async function proxyURL(proxyRaw, urlObj) {
	try {
		const URLs = proxyRaw.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
		const fullURL = URLs[Math.floor(Math.random() * URLs.length)];
		const parsedURL = new URL(fullURL);
		let newPath = parsedURL.pathname;
		if (newPath.endsWith('/')) newPath = newPath.slice(0, -1);
		newPath += urlObj.pathname + urlObj.search;
		const targetUrl = parsedURL.protocol + "//" + parsedURL.host + newPath;
		const res = await fetch(targetUrl);
		return new Response(res.body, { status: res.status, headers: res.headers });
	} catch (e) {
		return new Response("Proxy Error", { status: 502 });
	}
}

async function getSUB(urlList, request, uaText, userAgentHeader) {
	if (!Array.isArray(urlList) || urlList.length === 0) {
		return [[], ""];
	}
	const validList = urlList.filter(item => item && item.trim());
	let newapi = "";
	let subUrlsStr = "";

	const tasks = [];
	for (let i = 0; i < validList.length; i++) {
		tasks.push(getUrlItem(validList[i], request, uaText, userAgentHeader));
	}
	const results = await Promise.allSettled(tasks);
	for (let i = 0; i < results.length; i++) {
		const r = results[i];
		if (r.status !== 'fulfilled') continue;
		const txt = r.value;
		if (txt.includes('proxies') || txt.includes('"outbounds"')) {
			subUrlsStr += "|" + validList[i];
		} else if (txt.includes('://')) {
			newapi += txt + "\n";
		} else if (isValidBase64(txt)) {
			newapi += base64Decode(txt) + "\n";
		}
	}

	const list = await ADD(newapi);
	return [list, subUrlsStr];
}

async function getUrlItem(targetUrl, request, uaText, userAgentHeader) {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT);
	try {
		const newHeaders = new Headers(request.headers);
		newHeaders.set("User-Agent", "v2rayN/6.45 cmliu/CF-Workers-SUB " + uaText + "(" + userAgentHeader + ")");
		const req = new Request(targetUrl, {
			method: request.method,
			headers: newHeaders,
			body: request.method === "GET" ? null : request.body,
			redirect: "follow",
			signal: controller.signal
		});
		const res = await fetch(req);
		if (!res.ok) throw new Error("Request fail");
		return await res.text();
	} finally {
		clearTimeout(timer);
	}
}

function decodeNodeInputList(nodes) {
	const inputNodes = nodes.slice(0, 2000);
	if (inputNodes.every(node => typeof node === "string")) {
		const combined = inputNodes.join("\n");
		if (isBase64NodeInputCandidate(combined)) {
			return decodeBase64NodeInput(combined).slice(0, 2000);
		}
	}

	const result = [];
	for (const node of inputNodes) {
		if (typeof node !== "string") {
			result.push(node);
			continue;
		}
		if (!isBase64NodeInputCandidate(node)) {
			result.push(node);
			continue;
		}
		result.push(...decodeBase64NodeInput(node));
	}
	return result.slice(0, 2000);
}

function isBase64NodeInputCandidate(input) {
	const dataLines = input.split(/\r\n|\n|\r/)
		.map(line => line.trim())
		.filter(line => line && !/^[#;]/.test(line));
	if (dataLines.length === 0 || dataLines.some(line => /^[a-z][a-z0-9+.-]*:\/\//i.test(line))) return false;

	const compact = dataLines.join("").replace(/\s/g, "");
	if (compact.length < 12) return false;
	const base64Chars = (compact.match(/[A-Za-z0-9+/_=-]/g) || []).length;
	return base64Chars / compact.length >= 0.9;
}

function decodeBase64NodeInput(input) {
	const compact = input.split(/\r\n|\n|\r/)
		.map(line => line.trim())
		.filter(line => line && !/^[#;]/.test(line))
		.join("")
		.replace(/\s/g, "");
	if (!compact || !/^[A-Za-z0-9+/_-]+={0,2}$/.test(compact)) {
		throw new Error("Base64 格式无效：请检查是否包含非法字符或多余填充。支持标准/URL-safe Base64、换行和无 padding。");
	}
	if (/[+/]/.test(compact) && /[-_]/.test(compact)) {
		throw new Error("Base64 格式无效：标准 Base64 与 URL-safe Base64 字符不能混用。");
	}

	const firstPadding = compact.indexOf("=");
	const encoded = firstPadding < 0 ? compact : compact.slice(0, firstPadding);
	const suppliedPadding = firstPadding < 0 ? 0 : compact.length - firstPadding;
	const remainder = encoded.length % 4;
	if (remainder === 1) {
		throw new Error("Base64 格式无效：编码长度不正确。");
	}
	const requiredPadding = (4 - remainder) % 4;
	if (suppliedPadding && (suppliedPadding !== requiredPadding || compact.length % 4 !== 0)) {
		throw new Error("Base64 格式无效：padding 填充数量不正确。");
	}

	let decodedText;
	try {
		const standardBase64 =
			encoded.replace(/-/g, "+").replace(/_/g, "/") +
			"=".repeat(requiredPadding);
		const binary = atob(standardBase64);
		if (btoa(binary) !== standardBase64) {
			throw new Error("non-canonical base64");
		}
		const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
		decodedText = new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/^\uFEFF/, "");
	} catch (err) {
		if (err && (err.name === "TypeError" || err.name === "RangeError")) {
			throw new Error("Base64 解码结果不是有效的 UTF-8 文本。");
		}
		if (err && err.message === "non-canonical base64") {
			throw new Error("Base64 格式无效：编码内容不规范。");
		}
		throw new Error("Base64 解码失败：请确认复制内容完整且编码正确。");
	}

	if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/.test(decodedText)) {
		throw new Error("Base64 解码结果包含非文本控制字符，不是有效的节点列表。");
	}

	const nodeUriPattern = /^(?:vmess|vless|trojan(?:-go)?|ss|ssr|shadowsocks|shadowsocksr|snell|hysteria2?|hy2|tuic|socks(?:4a?|5h?)?|wireguard|wg|ssh|anytls|mieru|juicity|brook|http|https):\/\/\S+$/i;
	const lines = decodedText.split(/\r\n|\n|\r/)
		.map(line => line.trim())
		.filter(line => line && !/^(?:#|;|\/\/)/.test(line));
	if (lines.length === 0) {
		throw new Error("Base64 解码完成，但内容为空或只有注释，没有可导入的节点 URI。");
	}
	for (let i = 0; i < lines.length; i++) {
		if (!nodeUriPattern.test(lines[i])) {
			throw new Error(`Base64 解码结果第 ${i + 1} 行不是支持的节点 URI；支持 vmess、vless、trojan、ss/ssr、hysteria/hy2、tuic、socks、wireguard、ssh、anytls、mieru、juicity、brook 及 http(s)://。`);
		}
	}
	return lines;
}

function isValidBase64(str) {
	const clean = str.replace(/\s/g, '');
	return /^[A-Za-z0-9+/=]+$/.test(clean);
}

function encodeBase64(data) {
	const binData = new TextEncoder().encode(data);
	const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
	let result = "";
	let i = 0;
	const totalLen = binData.length;
	while (i < totalLen) {
		const a = binData[i++];
		const b = i < totalLen ? binData[i++] : 0;
		const c = i < totalLen ? binData[i++] : 0;
		result += chars[(a >> 2) & 0x3F];
		result += chars[((a & 3) << 4) | ((b >> 4) & 0x0F)];
		result += chars[((b & 0x0F) << 2) | ((c >> 6) & 0x03)];
		result += chars[c & 0x3F];
	}
	const padCount = (3 - (totalLen % 3)) % 3;
	if (padCount > 0) {
		result = result.substring(0, result.length - padCount);
		result += "==".substring(0, padCount);
	}
	return result;
}

function base64Decode(str) {
	const bytes = new Uint8Array(atob(str).split('').map(c => c.charCodeAt(0)));
	return new TextDecoder('utf-8').decode(bytes);
}

function prefixNodeName(groupName, nodeLine) {
	const line = (nodeLine || "").trim();
	if (!line) return nodeLine || "";
	const trimmedGroup = (groupName || "").trim();
	const prefix = "[" + trimmedGroup + "]-";

	if (line.toLowerCase().startsWith("vmess://")) {
		try {
			let payload = line.slice("vmess://".length).replace(/\s/g, '');
			let jsonStr = base64Decode(payload);
			const obj = JSON.parse(jsonStr);
			const originalPs = (typeof obj.ps === "string" && obj.ps.length > 0) ? obj.ps : (trimmedGroup || "node");
			if (originalPs.indexOf(prefix) === 0) {
				return nodeLine;
			}
			obj.ps = prefix + originalPs;
			const newJson = JSON.stringify(obj);
			let newB64;
			try {
				newB64 = btoa(unescape(encodeURIComponent(newJson)));
			} catch (e) {
				newB64 = encodeBase64(newJson);
			}
			return "vmess://" + newB64;
		} catch (e) {
			return nodeLine;
		}
	}

	if (line.indexOf("://") !== -1) {
		const hashIdx = line.indexOf("#");
		if (hashIdx !== -1) {
			const head = line.slice(0, hashIdx);
			const rawName = line.slice(hashIdx + 1);
			let decodedName;
			try {
				decodedName = decodeURIComponent(rawName);
			} catch (e) {
				decodedName = rawName;
			}
			if (decodedName.indexOf(prefix) === 0) {
				return nodeLine;
			}
			return head + "#" + prefix + decodedName;
		} else {
			return line + "#" + prefix + (trimmedGroup || "node");
		}
	}
	return nodeLine;
}

async function renderAdminPanel(request, env, groups, subBindList, urlObj, csrfToken) {
	const origin = urlObj.origin;

	let groupCheckHtml = "";
	if (groups.length === 0) {
		groupCheckHtml = '<div class="empty-tip">暂无分组，请先新增分组</div>';
	} else {
		for (const g of groups) {
			groupCheckHtml += `<label class="check-item">
				<input type="checkbox" class="group-check" value="${g.id}" data-gname="${escapeHtml(g.name)}">
				<span>${escapeHtml(g.name)}</span>
			</label>`;
		}
	}

	let subListHtml = "";
	if (subBindList.length === 0) {
		subListHtml = '<p class="empty-tip">暂无生成的订阅，勾选分组后创建</p>';
	} else {
		for (const bind of subBindList) {
			const subUrl = `${origin}?token=${bind.token}`;
			const bindGids = Array.isArray(bind.bindGroupIds) ? bind.bindGroupIds : [];
			const bindNames = bindGids.map(gid => {
				const g = groups.find(x => x.id === gid);
				return g ? g.name : "[已删除分组]";
			}).join("、");
			const displayName = bind.name || `订阅-${bindNames || "未绑定分组"}`;

			let editCheckHtml = "";
			if (groups.length === 0) {
				editCheckHtml = '<div class="empty-tip">暂无分组</div>';
			} else {
				const orderedGroups = [];
				for (const gid of bindGids) {
					const g = groups.find(x => x.id === gid);
					if (g && orderedGroups.indexOf(g) === -1) orderedGroups.push(g);
				}
				for (const g of groups) {
					if (orderedGroups.indexOf(g) === -1) orderedGroups.push(g);
				}
				for (const g of orderedGroups) {
					const checked = bindGids.indexOf(g.id) !== -1;
					editCheckHtml += `<div class="order-row${checked ? "" : " dim"}" data-gid="${g.id}">
						<span class="order-badge"></span>
						<input type="checkbox" class="edit-group-check" value="${g.id}"${checked ? " checked" : ""}>
						<span class="order-name">${escapeHtml(g.name)}</span>
						<span class="order-ctrl">
							<button type="button" class="btn small" onclick="moveGroup('${bind.token}','${g.id}',-1)">↑</button>
							<button type="button" class="btn small" onclick="moveGroup('${bind.token}','${g.id}',1)">↓</button>
						</span>
					</div>`;
				}
			}

			subListHtml += `<div class="sub-item" data-token="${bind.token}">
				<div class="sub-header-line">
					<span class="sub-name">${escapeHtml(displayName)}</span>
					<span class="sub-groups-small">(${escapeHtml(bindNames)})</span>
				</div>
				<div class="sub-url-row">
					<input class="sub-copy-input" readonly onclick="copySub(this)" value="${subUrl}">
					<button class="btn edit-sub" data-token="${bind.token}">编辑</button>
					<button class="btn danger del-sub" data-token="${bind.token}">删除</button>
				</div>
				<div class="sub-editor" id="editor-${bind.token}">
					<div class="field-label">订阅名称</div>
					<input type="text" class="edit-sub-name" placeholder="留空则自动用分组名拼接" value="${escapeHtml(bind.name || "")}">
					<div class="field-label field-label-row">
						<span>包含分组（↑ ↓ 调整订阅内节点顺序）</span>
						<span class="check-actions">
							<button type="button" class="btn small" onclick="toggleAllGroups('${bind.token}',true)">全选</button>
							<button type="button" class="btn small" onclick="toggleAllGroups('${bind.token}',false)">清空</button>
						</span>
					</div>
					<div class="order-list">${editCheckHtml}</div>
					<div class="editor-actions">
						<button class="btn save-green" onclick="saveSubBind('${bind.token}')">保存修改</button>
						<button class="btn" onclick="cancelSubBind('${bind.token}')">取消</button>
					</div>
				</div>
			</div>`;
		}
	}

	let groupEditHtml = "";
	for (const g of groups) {
		const nodeContent = g.nodes && g.nodes.length > 0 ? g.nodes.join('\n') : "";
		groupEditHtml += `<div class="group-item" data-gid="${g.id}">
			<input type="text" class="group-name" value="${escapeHtml(g.name)}" readonly>
			<button class="btn edit-btn" data-gid="${g.id}">编辑</button>
			<button class="btn danger" onclick="delGroup('${g.id}')">删除</button>
			<div class="node-wrap">
				<textarea class="node-area" readonly data-gid="${g.id}">${escapeHtml(nodeContent)}</textarea>
			</div>
		</div>`;
	}

	const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0">
<title>多分组勾选订阅管理面板</title>
<style>
*{margin:0;padding:0;box-sizing:border-box;}
body{font-family:"Microsoft Yahei",Arial,sans-serif;background:#fff;color:#333;padding:20px;line-height:1.6;}
.container{max-width:1200px;margin:0 auto;display:grid;grid-template-columns:1fr;gap:20px;}
@media(min-width:768px){.container{grid-template-columns:1fr 1fr;}}
.card{background:#f8f8f8;border:1px solid #ccc;padding:20px;}
.card-title{font-size:18px;font-weight:600;margin-bottom:16px;display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #ddd;padding-bottom:8px;}
.btn{background:#0066cc;color:#fff;border:none;padding:6px 16px;min-width:70px;white-space:nowrap;font-size:14px;cursor:pointer;}
.btn:hover{background:#0052a3;}
.btn.danger{background:#dd3333;}
.btn.danger:hover{background:#bb2222;}
.btn.save-green{background:#38b068;}
.btn.save-green:hover{background:#2f9357;}
.btn.small{padding:3px 10px;min-width:auto;font-size:12px;}
input,textarea{border:1px solid #ccc;padding:8px 12px;font-size:14px;background:#fff;}
input:focus,textarea:focus{border-color:#0066cc;outline:none;}
.group-name[readonly],.node-area[readonly]{background:#f0f0f0;cursor:default;}
textarea{min-height:180px;resize:vertical;margin:10px 0;width:100%;}
.group-item{padding:12px;background:#fff;border:1px solid #ddd;margin-bottom:10px;display:flex;flex-wrap:wrap;align-items:center;gap:12px;}
.node-wrap{width:100%;}
.empty-tip{color:#888;text-align:center;padding:30px 0;}
.check-wrap{display:flex;flex-wrap:wrap;gap:10px;margin-bottom:12px;}
.check-item{display:flex;align-items:center;gap:4px;padding:4px 8px;background:#fff;border:1px solid #ddd;}
.sub-name-input{margin-bottom:12px;}
.sub-item{background:#fff;border:1px solid #ddd;padding:10px;margin-bottom:8px;}
.sub-header-line{display:flex;gap:8px;align-items:center;margin-bottom:6px;flex-wrap:wrap;}
.sub-name{font-weight:bold;}
.sub-groups-small{font-size:13px;color:#666;}
.sub-url-row{display:flex;gap:8px;align-items:center;}
.sub-copy-input{flex:1;min-width:120px;}
.sub-editor{display:none;margin-top:10px;padding-top:10px;border-top:1px dashed #ddd;}
.field-label{font-size:13px;color:#555;margin:8px 0 6px;}
.field-label-row{display:flex;justify-content:space-between;align-items:center;}
.check-actions{display:flex;gap:6px;}
.order-list{margin-bottom:10px;}
.order-row{display:flex;align-items:center;gap:8px;padding:5px 8px;background:#fff;border:1px solid #ddd;margin-bottom:6px;}
.order-row.dim{background:#fafafa;}
.order-row.dim .order-name{color:#999;}
.order-badge{width:18px;text-align:center;font-size:13px;font-weight:bold;color:#0066cc;flex:none;}
.order-name{flex:1;font-size:14px;word-break:break-all;}
.order-ctrl{display:flex;gap:6px;flex:none;}
.editor-actions{display:flex;gap:8px;margin-top:4px;}
.toast-wrap{position:fixed;left:50%;top:18px;transform:translateX(-50%);z-index:9999;display:flex;flex-direction:column;align-items:center;gap:8px;pointer-events:none;}
.toast{background:#333;color:#fff;padding:8px 16px;font-size:14px;border-radius:4px;box-shadow:0 4px 14px rgba(0,0,0,.18);max-width:80vw;opacity:0;transform:translateY(-10px);transition:opacity .22s ease,transform .22s ease;}
.toast.show{opacity:1;transform:translateY(0);}
.toast.ok{background:#2f9357;}
.toast.err{background:#c9302c;}
.modal-mask{position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:10000;display:none;align-items:center;justify-content:center;padding:20px;}
.modal-box{background:#fff;border:1px solid #ddd;padding:22px 20px 16px;max-width:380px;width:100%;box-shadow:0 8px 30px rgba(0,0,0,.25);}
.modal-msg{font-size:15px;color:#333;margin-bottom:18px;line-height:1.6;word-break:break-all;}
.modal-actions{display:flex;gap:10px;justify-content:flex-end;}
.add-group-inline{display:flex;gap:8px;align-items:center;flex-wrap:wrap;}
.add-group-inline input{width:170px;padding:6px 10px;font-size:14px;}
code{font-family:monospace;background:#eee;padding:2px 6px;}
hr{margin:15px 0;border:0;border-top:1px solid #ddd;}
.mt-10{margin-top:10px;}
</style>
</head>
<body>
<div class="toast-wrap" id="toastWrap"></div>
<div class="modal-mask" id="modalMask">
	<div class="modal-box">
		<div class="modal-msg" id="modalMsg"></div>
		<div class="modal-actions">
			<button class="btn" id="modalCancel">取消</button>
			<button class="btn danger" id="modalOk">确认</button>
		</div>
	</div>
</div>
<div class="container">
<div class="card">
<div class="card-title">
<span>节点分组管理</span>
<span class="add-group-inline">
	<input type="text" id="newGroupName" placeholder="新分组名称">
	<button class="btn" id="addGroupBtn">新增分组</button>
</span>
</div>
<div id="groupEditList">${groupEditHtml}</div>
</div>
<div class="card">
<div class="card-title">
<span>勾选分组生成订阅</span>
<button class="btn" id="createSubBtn">生成订阅链接</button>
</div>
<div class="sub-name-input">
<input type="text" id="customSubName" placeholder="可选：输入自定义订阅名称，留空自动使用分组名拼接">
</div>
<div class="check-wrap" id="groupCheckWrap">${groupCheckHtml}</div>
<hr>
<h4>已创建订阅列表（可编辑名称与分组）</h4>
<div id="subList">${subListHtml}</div>
</div>
</div>
<script>
const CSRF_TOKEN = "${escapeHtml(csrfToken)}";
(function(){
const origin = "${origin}";
async function postReq(data){
data._csrf = CSRF_TOKEN;
const res = await fetch(location.href,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)});
const responseText = await res.text();
let responseData;
try{
	responseData = JSON.parse(responseText);
}catch(e){
	responseData = {msg:responseText || ("HTTP " + res.status)};
}
if(!responseData || typeof responseData !== "object" || Array.isArray(responseData)){
	responseData = {msg:String(responseData ?? "")};
}
responseData._httpStatus = res.status;
return responseData;
}

function isSessionExpiredResponse(ret){
if(!ret) return false;
const status = Number(ret._httpStatus ?? ret.status);
if(status === 401 || status === 403) return true;
const message = [ret.msg, ret.error, ret.message, ret._responseText]
	.filter(value => value !== undefined && value !== null)
	.join(" ");
return /\\bcsrf\\b|\\brefresh\\s+admin\\s+page\\b|\\b(?:token|session|login)\\s+(?:(?:has|is)\\s+)?(?:expired|invalid)\\b|\\b(?:expired|invalid)\\s+(?:token|session)\\b/i.test(message);
}

function saveErrorMessage(action, ret){
if(isSessionExpiredResponse(ret)){
	return "管理会话已过期或校验失效，请刷新管理页面；若仍失败请重新登录后再保存";
}
const reason = ret && (ret.msg || ret.error || ret.message || ret._responseText);
return action + "：" + (reason || "请稍后重试");
}

function showToast(msg, type){
	const wrap = document.getElementById("toastWrap");
	if(!wrap){ return; }
	const el = document.createElement("div");
	el.className = "toast " + (type === "err" ? "err" : "ok");
	el.textContent = msg;
	wrap.appendChild(el);
	requestAnimationFrame(function(){ el.classList.add("show"); });
	window.setTimeout(function(){
		el.classList.remove("show");
		window.setTimeout(function(){ if(el.parentNode) el.parentNode.removeChild(el); }, 260);
	}, 5000);
}
window.showToast = showToast;

window.copySub = async function(inputEl){
	inputEl.select();
	try{
		await navigator.clipboard.writeText(inputEl.value);
	}catch(e){
		try{ document.execCommand("copy"); }catch(err){}
	}
	if(inputEl.setSelectionRange){
		try{ inputEl.setSelectionRange(0, inputEl.value.length); }catch(e){}
	}
	showToast("订阅链接已复制", "ok");
};

function closeAllGroupEdit(){
const n=document.querySelectorAll(".group-name");
const t=document.querySelectorAll(".node-area");
const b=document.querySelectorAll(".edit-btn");
for(let el of n) el.readOnly=true;
for(let el of t) el.readOnly=true;
for(let el of b){el.innerText="编辑";el.classList.remove("save-green");el.onclick=handleGroupEdit;}
}
function handleGroupEdit(e){
closeAllGroupEdit();
const gid=e.target.dataset.gid;
const item=document.querySelector('.group-item[data-gid="'+gid+'"]');
const nameIn=item.querySelector(".group-name");
const textArea=item.querySelector(".node-area");
nameIn.readOnly=false;textArea.readOnly=false;nameIn.focus();
e.target.innerText="保存";e.target.classList.add("save-green");
e.target.onclick=()=>saveGroup(gid);
}
async function saveGroup(gid){
const item=document.querySelector('.group-item[data-gid="'+gid+'"]');
const nameVal=item.querySelector(".group-name").value.trim();
const nodesVal=item.querySelector(".node-area").value.split("\\n").filter(x=>x.trim());
const ret2 = await postReq({action:"updateGroupNodes",gid,nodes:nodesVal});
if(!ret2 || ret2.code!==0 || isSessionExpiredResponse(ret2)){
	showToast(saveErrorMessage("节点保存失败",ret2),"err");
	return;
}
const ret1 = await postReq({action:"updateGroupName",gid,name:nameVal});
if(!ret1 || ret1.code!==0 || isSessionExpiredResponse(ret1)){
	showToast(saveErrorMessage("分组名称保存失败",ret1),"err");
	return;
}
const btn = item.querySelector(".edit-btn");
const nameIn = item.querySelector(".group-name");
const ta = item.querySelector(".node-area");
nameIn.readOnly=true;
ta.readOnly=true;
btn.innerText="编辑";
btn.classList.remove("save-green");
btn.onclick=handleGroupEdit;

// 同步更新右侧“勾选分组”区域和所有订阅编辑器中的该分组名称
const topCheck = document.querySelector('#groupCheckWrap .group-check[value="' + gid + '"]');
if(topCheck){
	topCheck.dataset.gname = nameVal;
	const labelSpan = topCheck.parentElement.querySelector("span");
	if(labelSpan) labelSpan.textContent = nameVal;
}
document.querySelectorAll('.order-row[data-gid="' + gid + '"] .order-name').forEach(function(el){
	el.textContent = nameVal;
});

showToast("分组已保存","ok");
}

function confirmDialog(msg){
	return new Promise(function(resolve){
		const mask = document.getElementById("modalMask");
		const msgEl = document.getElementById("modalMsg");
		const cancelBtn = document.getElementById("modalCancel");
		const okBtn = document.getElementById("modalOk");
		if(!mask || !msgEl || !cancelBtn || !okBtn){ resolve(false); return; }
		let finished = false;
		msgEl.textContent = msg;
		mask.style.display = "flex";
		cancelBtn.textContent = "取消";
		const finish = function(val){
			if(finished) return;
			finished = true;
			mask.style.display = "none";
			cancelBtn.onclick = null;
			okBtn.onclick = null;
			resolve(val);
		};
		cancelBtn.onclick = function(){ finish(false); };
		okBtn.onclick = function(){ finish(true); };
	});
}

document.getElementById("addGroupBtn").onclick = async function(){
	const inp = document.getElementById("newGroupName");
	if(!inp) return;
	const name = inp.value.trim();
	if(!name){ showToast("请先输入分组名称", "err"); inp.focus(); return; }
	const ret = await postReq({action:"addGroup",name:name});
	if(ret.code!==0){
		showToast("新增分组失败","err");
		return;
	}
	const group = ret.group;
	if(!group || !group.id){
		showToast("分组已创建，但未收到分组信息，请刷新页面查看","err");
		return;
	}
	inp.value="";

	// 1. 构造左侧分组编辑卡片
	const newItemEl = document.createElement("div");
	newItemEl.className = "group-item";
	newItemEl.dataset.gid = group.id;

	const nameIn = document.createElement("input");
	nameIn.type = "text";
	nameIn.className = "group-name";
	nameIn.value = group.name || "";
	nameIn.readOnly = true;

	const newEditBtn = document.createElement("button");
	newEditBtn.type = "button";
	newEditBtn.className = "btn edit-btn";
	newEditBtn.dataset.gid = group.id;
	newEditBtn.textContent = "编辑";

	const newDelBtn = document.createElement("button");
	newDelBtn.type = "button";
	newDelBtn.className = "btn danger";
	newDelBtn.dataset.gid = group.id;
	newDelBtn.textContent = "删除";

	const nodeWrap = document.createElement("div");
	nodeWrap.className = "node-wrap";
	const textArea = document.createElement("textarea");
	textArea.className = "node-area";
	textArea.dataset.gid = group.id;
	textArea.readOnly = true;
	nodeWrap.appendChild(textArea);

	newItemEl.appendChild(nameIn);
	newItemEl.appendChild(newEditBtn);
	newItemEl.appendChild(newDelBtn);
	newItemEl.appendChild(nodeWrap);

	const listWrap = document.querySelector("#groupEditList");
	if(!listWrap){
		showToast("分组已创建，请刷新页面查看","ok");
		return;
	}
	listWrap.insertAdjacentElement("afterbegin", newItemEl);

	// 2. 同步添加到右侧顶部“勾选分组生成订阅”的复选框列表
	const checkWrap = document.getElementById("groupCheckWrap");
	if(checkWrap){
		const emptyTip = checkWrap.querySelector(".empty-tip");
		if(emptyTip) emptyTip.remove();

		const labelEl = document.createElement("label");
		labelEl.className = "check-item";

		const cbEl = document.createElement("input");
		cbEl.type = "checkbox";
		cbEl.className = "group-check";
		cbEl.value = group.id;
		cbEl.dataset.gname = group.name || "";

		const spanEl = document.createElement("span");
		spanEl.textContent = group.name || "";

		labelEl.appendChild(cbEl);
		labelEl.appendChild(spanEl);
		checkWrap.insertAdjacentElement("afterbegin", labelEl);
	}

	// 3. 同步添加到右侧所有“已创建订阅列表”的编辑面板（.order-list）中
	document.querySelectorAll(".sub-item").forEach(function(subItem){
		const token = subItem.dataset.token;
		const orderList = subItem.querySelector(".order-list");
		if(!orderList) return;

		const emptyTip = orderList.querySelector(".empty-tip");
		if(emptyTip) emptyTip.remove();

		const row = document.createElement("div");
		row.className = "order-row dim";
		row.dataset.gid = group.id;

		const badge = document.createElement("span");
		badge.className = "order-badge";

		const cb = document.createElement("input");
		cb.type = "checkbox";
		cb.className = "edit-group-check";
		cb.value = group.id;
		cb.addEventListener("change", function(){
			const ed = document.getElementById("editor-" + token);
			renumberEditor(ed);
		});

		const nameSpan = document.createElement("span");
		nameSpan.className = "order-name";
		nameSpan.textContent = group.name || "";

		const ctrlSpan = document.createElement("span");
		ctrlSpan.className = "order-ctrl";

		const upBtn = document.createElement("button");
		upBtn.type = "button";
		upBtn.className = "btn small";
		upBtn.textContent = "↑";
		upBtn.onclick = function(){ moveGroup(token, group.id, -1); };

		const downBtn = document.createElement("button");
		downBtn.type = "button";
		downBtn.className = "btn small";
		downBtn.textContent = "↓";
		downBtn.onclick = function(){ moveGroup(token, group.id, 1); };

		ctrlSpan.appendChild(upBtn);
		ctrlSpan.appendChild(downBtn);

		row.appendChild(badge);
		row.appendChild(cb);
		row.appendChild(nameSpan);
		row.appendChild(ctrlSpan);

		orderList.appendChild(row);
	});

	newEditBtn.onclick = handleGroupEdit;
	newDelBtn.onclick = function(){ delGroup(group.id); };
	closeAllGroupEdit();
	nameIn.readOnly = false;
	textArea.readOnly = false;
	newEditBtn.textContent = "保存";
	newEditBtn.classList.add("save-green");
	newEditBtn.onclick = () => saveGroup(group.id);
	setTimeout(function(){ nameIn.focus(); }, 50);
	showToast("分组已创建，右侧列表已同步更新","ok");
};
document.getElementById("newGroupName").addEventListener("keydown", function(ev){
	if(ev.key === "Enter"){ document.getElementById("addGroupBtn").click(); }
});

window.delGroup=async function(gid){
	const ok = await confirmDialog("确认删除该分组？绑定该分组的订阅会移除该分组");
	if(!ok) return;
	await postReq({action:"delGroup",gid});
	location.reload();
};

document.getElementById("createSubBtn").onclick=async function(){
	const checks=document.querySelectorAll("#groupCheckWrap .group-check:checked");
	const bindGids=[];
	checks.forEach(cb=>bindGids.push(cb.value));
	if(bindGids.length===0){
		showToast("请至少勾选一个分组", "err");
		return;
	}
	const customName = document.getElementById("customSubName").value.trim();
	await postReq({action:"createSubBind",bindGids,subName:customName});
	location.reload();
};

window.editSubBind = function(token){
	const ed = document.getElementById("editor-"+token);
	if(!ed) return;
	const wasOpen = ed.style.display === "block";
	document.querySelectorAll(".sub-editor").forEach(function(el){ el.style.display="none"; });
	ed.style.display = wasOpen ? "none" : "block";
};
window.cancelSubBind = function(token){
	const ed = document.getElementById("editor-"+token);
	if(ed) ed.style.display="none";
};

function renumberEditor(ed){
	if(!ed) return;
	let n = 0;
	ed.querySelectorAll(".order-row").forEach(function(row){
		const cb = row.querySelector(".edit-group-check");
		const badge = row.querySelector(".order-badge");
		if(cb && cb.checked){
			n++;
			if(badge) badge.textContent = String(n);
			row.classList.remove("dim");
		}else{
			if(badge) badge.textContent = "";
			row.classList.add("dim");
		}
	});
}

window.moveGroup = function(token, gid, dir){
	const ed = document.getElementById("editor-"+token);
	if(!ed) return;
	const row = ed.querySelector('.order-row[data-gid="' + gid + '"]');
	if(!row) return;
	const sibling = dir < 0 ? row.previousElementSibling : row.nextElementSibling;
	if(!sibling || !sibling.classList || !sibling.classList.contains("order-row")) return;
	if(dir < 0){
		row.parentNode.insertBefore(row, sibling);
	}else{
		row.parentNode.insertBefore(row, sibling.nextElementSibling);
	}
	renumberEditor(ed);
};

window.toggleAllGroups = function(token, val){
	const ed = document.getElementById("editor-"+token);
	if(!ed) return;
	ed.querySelectorAll(".edit-group-check").forEach(function(cb){ cb.checked = !!val; });
	renumberEditor(ed);
};

document.querySelectorAll(".sub-editor").forEach(function(ed){
	ed.querySelectorAll(".edit-group-check").forEach(function(cb){
		cb.addEventListener("change", function(){ renumberEditor(ed); });
	});
	renumberEditor(ed);
});

window.saveSubBind = async function(token){
	const ed = document.getElementById("editor-"+token);
	if(!ed) return;
	const name = ed.querySelector(".edit-sub-name").value.trim();
	const rows = ed.querySelectorAll(".order-row");
	const gids = [];
	rows.forEach(row=>{
		const cb = row.querySelector(".edit-group-check");
		if(cb && cb.checked) gids.push(cb.value);
	});
	if(gids.length===0){
		showToast("请至少勾选一个分组，否则订阅会变成空链接", "err");
		return;
	}
	const r = await postReq({action:"updateSubBind",token:token,subName:name,bindGids:gids});
	if(r && r.code===0){
		location.reload();
	}else{
		showToast("保存失败：" + (r && r.msg ? r.msg : "请稍后重试"), "err");
	}
};

document.querySelectorAll(".edit-sub").forEach(btn=>{
	btn.onclick=function(){ editSubBind(this.dataset.token); };
});

document.querySelectorAll(".del-sub").forEach(btn=>{
btn.onclick=async function(){
	const tok=this.dataset.token;
	const ok = await confirmDialog("确认删除该订阅，对应访问将立即失效");
	if(!ok) return;
	await postReq({action:"delSubBind",token:tok});
	location.reload();
};
});

document.querySelectorAll(".edit-btn").forEach(btn=>btn.onclick=handleGroupEdit);
})();
</script>
</body></html>`;
	return new Response(html, { headers: { "Content-Type": "text/html;charset=utf-8" } });
}
