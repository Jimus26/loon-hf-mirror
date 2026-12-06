import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const V2_PLUGIN_PATH = path.join(ROOT_DIR, 'hf-mirror.lpx');
const LEGACY_PLUGIN_PATH = path.join(ROOT_DIR, 'hf-mirror-legacy.plugin');

/**
 * Parse a Loon plugin (.lpx / .plugin) into metadata headers and named sections.
 */
function parseLoonPlugin(content) {
  const meta = {};
  const sections = {};
  let currentSection = null;

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith('#!')) {
      const match = line.match(/^#!([a-zA-Z0-9_]+)\s*=\s*(.*)$/);
      if (match) {
        meta[match[1]] = match[2].trim();
      }
      continue;
    }

    if (line.startsWith('#') || line.startsWith('//') || line.startsWith(';')) {
      continue;
    }

    const sectionMatch = line.match(/^\[([^\]]+)\]$/);
    if (sectionMatch) {
      currentSection = sectionMatch[1].trim();
      if (!sections[currentSection]) {
        sections[currentSection] = [];
      }
      continue;
    }

    if (currentSection) {
      sections[currentSection].push(line);
    }
  }

  return { meta, sections };
}

/**
 * Simulate Loon Rewrite v2 evaluation for request rules of the form:
 *   request if ${mode} == "<mode>" && ${url} ~= /<pattern>/<flags> [as <cap>] then <action>
 * Per Loon official docs (nsloon.app/docs/Rewrite/rewrite_v2):
 *   redirect() and url.replace() replace ONLY the substring matched by the URL regex,
 *   preserving the unmatched remainder of the URL.
 *   Capture groups via `as <name>` are referenced as `${<name>.1}`, `${<name>.2}`, etc.
 */
function evaluateRewriteV2(rules, { url, mode = '307', mirror = 'https://hf-mirror.com' }) {
  for (const rule of rules) {
    const m = rule.match(
      /^request\s+if\s+\$\{mode\}\s*==\s*"([^"]+)"\s*&&\s*\$\{url\}\s*~=\s*\/(.+)\/([ims]*)(?:\s+as\s+([a-zA-Z_][a-zA-Z0-9_]*))?\s+then\s+(redirect\((302|307),\s*"([^"]+)"\)|url\.replace\("([^"]+)"\))$/
    );
    assert.ok(m, `Invalid Loon Rewrite v2 rule syntax: ${rule}`);

    const [, ruleMode, pattern, flags, capName, , redirectStatus, redirectTpl, replaceTpl] = m;
    if (ruleMode !== mode) continue;

    const regex = new RegExp(pattern, flags);
    const match = url.match(regex);
    if (!match) continue;

    const template = redirectTpl ?? replaceTpl;
    let replacement = template.replace(/\$\{mirror\}/g, mirror);
    if (capName) {
      replacement = replacement.replace(
        new RegExp(`\\$\\{${capName}\\.(\\d+)\\}`, 'g'),
        (_, idx) => match[Number(idx)] ?? ''
      );
    }
    const rewrittenUrl = url.replace(regex, replacement);

    return {
      matched: true,
      action: redirectStatus ? 'redirect' : 'url.replace',
      status: redirectStatus ? Number(redirectStatus) : null,
      url: rewrittenUrl,
    };
  }

  return { matched: false, action: null, status: null, url };
}

/**
 * Simulate Loon classic Rewrite evaluation:
 *   <regex> 307 <replacement>
 */
function evaluateRewriteLegacy(rules, url) {
  for (const rule of rules) {
    const m = rule.match(/^(\S+)\s+(302|307|header)\s+(\S+)$/);
    assert.ok(m, `Invalid Loon classic Rewrite rule syntax: ${rule}`);
    const [, pattern, action, replacement] = m;
    const regex = new RegExp(pattern);
    if (!regex.test(url)) continue;
    return {
      matched: true,
      action,
      url: url.replace(regex, replacement),
    };
  }
  return { matched: false, action: null, url };
}

test('hf-mirror.lpx (Loon 3.5.1+ v2 plugin)', async (t) => {
  assert.ok(fs.existsSync(V2_PLUGIN_PATH), 'hf-mirror.lpx must exist');
  const content = fs.readFileSync(V2_PLUGIN_PATH, 'utf8');
  const { meta, sections } = parseLoonPlugin(content);

  await t.test('contains required Loon plugin metadata headers', () => {
    const requiredKeys = [
      'name',
      'desc',
      'author',
      'homepage',
      'loon_version',
      'date',
      'tag',
      'type',
    ];
    for (const key of requiredKeys) {
      assert.ok(meta[key] && meta[key].length > 0, `Missing required metadata #!${key}`);
    }
    assert.equal(meta.type, 'normal');
    assert.match(meta.loon_version, /^3\.5\.1\(978\)$/);
    assert.match(meta.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.match(meta.homepage, /^https:\/\/github\.com\/Jimus26\//);
  });

  await t.test('uses standard Loon v2 sections without legacy [URL Rewrite]', () => {
    assert.ok(sections.Argument, 'Missing [Argument] section');
    assert.ok(sections.Rule, 'Missing [Rule] section');
    assert.ok(sections.Host, 'Missing [Host] section');
    assert.ok(sections.Rewrite, 'Missing [Rewrite] section');
    assert.ok(sections.Mitm, 'Missing [Mitm] section');
    assert.equal(sections['URL Rewrite'], undefined, 'Must use [Rewrite], not [URL Rewrite]');
  });

  await t.test('declares [Argument] parameters for mode and mirror', () => {
    const argText = sections.Argument.join('\n');
    assert.match(argText, /^mode\s*=\s*select,\s*"307",\s*"replace",\s*"302",\s*type=string/m);
    assert.match(argText, /^mirror\s*=\s*input,\s*"https:\/\/hf-mirror\.com",\s*type=string/m);
  });

  await t.test('routes hf-mirror.com and search.lmstudio.ai via DIRECT in [Rule]', () => {
    assert.ok(
      sections.Rule.some((r) => /^DOMAIN-SUFFIX,\s*hf-mirror\.com,\s*DIRECT$/.test(r)),
      'Expected DOMAIN-SUFFIX, hf-mirror.com, DIRECT in [Rule]'
    );
    assert.ok(
      sections.Rule.some((r) => /^DOMAIN,\s*search\.lmstudio\.ai,\s*DIRECT$/.test(r)),
      'Expected DOMAIN, search.lmstudio.ai, DIRECT in [Rule]'
    );
  });

  await t.test('pins Cloudflare-backed CDN hosts (including search.lmstudio.ai) to optimized IP in [Host]', () => {
    const hostMap = Object.fromEntries(
      sections.Host.map((line) => {
        const [k, v] = line.split('=').map((s) => s.trim());
        return [k, v];
      })
    );
    const cfDomains = [
      'cas-bridge.xethub.hf-mirror.com',
      'cdn-lfs.hf-mirror.com',
      'cdn-lfs-us-1.hf-mirror.com',
      'cdn-lfs-eu-1.hf-mirror.com',
      'search.lmstudio.ai',
    ];
    for (const domain of cfDomains) {
      assert.match(hostMap[domain] ?? '', /^\d{1,3}(\.\d{1,3}){3}$/, `Missing IPv4 [Host] mapping for ${domain}`);
    }
    assert.equal(hostMap['hf-mirror.com'], undefined, 'Must not pin non-CF hf-mirror.com to CF IP');
    assert.equal(
      hostMap['cas-server.xethub.hf-mirror.com'],
      undefined,
      'Must not pin non-CF cas-server.xethub.hf-mirror.com to CF IP'
    );
  });

  await t.test('configures [Mitm] for HF main & mirrorable storage domains (never hf-mirror or search.lmstudio.ai)', () => {
    const hostnameLine = sections.Mitm.find((l) => l.startsWith('hostname'));
    assert.ok(hostnameLine, 'Missing hostname in [Mitm]');
    const hosts = hostnameLine
      .replace(/^hostname\s*=\s*/, '')
      .split(',')
      .map((h) => h.trim());

    const requiredHosts = [
      'huggingface.co',
      'www.huggingface.co',
      'hf.co',
      'www.hf.co',
      'cas-bridge.xethub.hf.co',
      'cas-server.xethub.hf.co',
      'cdn-lfs.hf.co',
      'cdn-lfs-us-1.hf.co',
      'cdn-lfs-eu-1.hf.co',
      'cdn-lfs.huggingface.co',
      'cdn-lfs-us-1.huggingface.co',
      'cdn-lfs-eu-1.huggingface.co',
    ];
    for (const requiredHost of requiredHosts) {
      assert.ok(hosts.includes(requiredHost), `Missing ${requiredHost} in [Mitm] hostname`);
    }
    assert.ok(!hosts.includes('*.hf.co'), 'Must not wildcard MitM *.hf.co');
    assert.ok(!hosts.includes('*.huggingface.co'), 'Must not wildcard MitM *.huggingface.co');
    assert.ok(!hosts.includes('hf-mirror.com'), 'Must not MitM hf-mirror.com');
    assert.ok(!hosts.includes('*.hf-mirror.com'), 'Must not MitM *.hf-mirror.com');
    assert.ok(
      !hosts.includes('search.lmstudio.ai'),
      'Must not MitM search.lmstudio.ai (Electron rejects MitM CA)'
    );
  });

  await t.test('rewrites huggingface.co and hf.co URLs across all modes', () => {
    const cases = [
      [
        'https://huggingface.co/gpt2/resolve/main/config.json',
        'https://hf-mirror.com/gpt2/resolve/main/config.json',
      ],
      [
        'https://www.huggingface.co/meta-llama/Llama-3-8B',
        'https://hf-mirror.com/meta-llama/Llama-3-8B',
      ],
      [
        'https://hf.co/deepseek-ai/DeepSeek-R1/resolve/main/model.safetensors?download=true',
        'https://hf-mirror.com/deepseek-ai/DeepSeek-R1/resolve/main/model.safetensors?download=true',
      ],
      [
        'https://www.hf.co/datasets/squad',
        'https://hf-mirror.com/datasets/squad',
      ],
      [
        'http://hf.co/api/models',
        'https://hf-mirror.com/api/models',
      ],
      [
        'https://hf.co',
        'https://hf-mirror.com',
      ],
      [
        'https://huggingface.co?tab=models',
        'https://hf-mirror.com?tab=models',
      ],
    ];

    for (const [input, expected] of cases) {
      const res307 = evaluateRewriteV2(sections.Rewrite, { url: input, mode: '307' });
      assert.equal(res307.matched, true, `307 should match ${input}`);
      assert.equal(res307.action, 'redirect');
      assert.equal(res307.status, 307);
      assert.equal(res307.url, expected);

      const res302 = evaluateRewriteV2(sections.Rewrite, { url: input, mode: '302' });
      assert.equal(res302.matched, true, `302 should match ${input}`);
      assert.equal(res302.action, 'redirect');
      assert.equal(res302.status, 302);
      assert.equal(res302.url, expected);

      const resReplace = evaluateRewriteV2(sections.Rewrite, { url: input, mode: 'replace' });
      assert.equal(resReplace.matched, true, `replace should match ${input}`);
      assert.equal(resReplace.action, 'url.replace');
      assert.equal(resReplace.url, expected);
    }
  });

  await t.test('supports custom mirror argument', () => {
    const res = evaluateRewriteV2(sections.Rewrite, {
      url: 'https://hf.co/gpt2/resolve/main/config.json',
      mode: '307',
      mirror: 'https://custom-hf.example.com',
    });
    assert.equal(res.matched, true);
    assert.equal(res.url, 'https://custom-hf.example.com/gpt2/resolve/main/config.json');
  });

  await t.test('redirects XetHub and LFS CDN storage domains to *.hf-mirror.com', () => {
    const storageCases = [
      [
        'https://cas-bridge.xethub.hf.co/xet-bridge-us/6b12dabab/hash123?Expires=1796564027&Signature=abc%3D',
        'https://cas-bridge.xethub.hf-mirror.com/xet-bridge-us/6b12dabab/hash123?Expires=1796564027&Signature=abc%3D',
      ],
      [
        'https://cas-server.xethub.hf.co/reconstructions/abc123',
        'https://cas-server.xethub.hf-mirror.com/reconstructions/abc123',
      ],
      [
        'https://cdn-lfs.hf.co/repos/aa/bb/blob?Signature=xyz',
        'https://cdn-lfs.hf-mirror.com/repos/aa/bb/blob?Signature=xyz',
      ],
      [
        'https://cdn-lfs-us-1.hf.co/repos/aa/bb/blob',
        'https://cdn-lfs-us-1.hf-mirror.com/repos/aa/bb/blob',
      ],
      [
        'https://cdn-lfs-eu-1.huggingface.co/repos/aa/bb/blob',
        'https://cdn-lfs-eu-1.hf-mirror.com/repos/aa/bb/blob',
      ],
    ];

    for (const [input, expected] of storageCases) {
      for (const mode of ['307', '302', 'replace']) {
        const res = evaluateRewriteV2(sections.Rewrite, { url: input, mode });
        assert.equal(res.matched, true, `mode=${mode} should match ${input}`);
        assert.equal(res.url, expected);
      }
    }
  });

  await t.test('does not rewrite search.lmstudio.ai (handled via [Host] without MitM)', () => {
    const urls = [
      'https://search.lmstudio.ai/v1/hf-proxy/Qwen/Qwen2.5-7B-Instruct/resolve/main/model.safetensors',
      'https://search.lmstudio.ai/v1/search?q=qwen',
    ];
    for (const url of urls) {
      for (const mode of ['307', '302', 'replace']) {
        const res = evaluateRewriteV2(sections.Rewrite, { url, mode });
        assert.equal(res.matched, false, `mode=${mode} must NOT rewrite ${url}`);
      }
    }
  });

  await t.test('does not match mirror domains, unknown subdomains, or lookalike domains', () => {
    const nonMatching = [
      'https://hf-mirror.com/gpt2/resolve/main/config.json',
      'https://cas-bridge.xethub.hf-mirror.com/xet-bridge-us/signed-file',
      'https://cdn-lfs-us-1.hf-mirror.com/repos/signed-blob',
      'https://unknown.hf.co/foo',
      'https://hf.co.evil.com/phishing',
      'https://huggingface.co.evil.com/phishing',
      'https://github.com/huggingface/transformers',
    ];

    for (const url of nonMatching) {
      for (const mode of ['307', '302', 'replace']) {
        const res = evaluateRewriteV2(sections.Rewrite, { url, mode });
        assert.equal(res.matched, false, `mode=${mode} must NOT match ${url}`);
      }
    }
  });
});

test('hf-mirror-legacy.plugin (Loon < 3.5.1 classic compatibility)', async (t) => {
  assert.ok(fs.existsSync(LEGACY_PLUGIN_PATH), 'hf-mirror-legacy.plugin must exist');
  const content = fs.readFileSync(LEGACY_PLUGIN_PATH, 'utf8');
  const { meta, sections } = parseLoonPlugin(content);

  await t.test('has required metadata, DIRECT rule, MitM, and classic 307 rewrite', () => {
    assert.ok(meta.name);
    assert.ok(meta.desc);
    assert.ok(meta.author);
    assert.ok(sections.Rule.some((r) => /^DOMAIN-SUFFIX,\s*hf-mirror\.com,\s*DIRECT$/.test(r)));
    assert.ok(
      sections.Mitm.some(
        (l) => l.includes('huggingface.co') && l.includes('hf.co') && l.includes('cas-bridge.xethub.hf.co')
      )
    );
    assert.ok(sections.Rewrite && sections.Rewrite.length >= 2);
  });

  await t.test('redirects main & storage HF domains via 307 and ignores unsafe URLs', () => {
    const res1 = evaluateRewriteLegacy(
      sections.Rewrite,
      'https://hf.co/gpt2/resolve/main/config.json'
    );
    assert.equal(res1.matched, true);
    assert.equal(res1.action, '307');
    assert.equal(res1.url, 'https://hf-mirror.com/gpt2/resolve/main/config.json');

    const res2 = evaluateRewriteLegacy(
      sections.Rewrite,
      'https://huggingface.co/meta-llama/Llama-3-8B?download=true'
    );
    assert.equal(res2.matched, true);
    assert.equal(res2.url, 'https://hf-mirror.com/meta-llama/Llama-3-8B?download=true');

    const resXet = evaluateRewriteLegacy(
      sections.Rewrite,
      'https://cas-bridge.xethub.hf.co/xet-bridge-us/signed-file?Expires=123'
    );
    assert.equal(resXet.matched, true);
    assert.equal(resXet.action, '307');
    assert.equal(
      resXet.url,
      'https://cas-bridge.xethub.hf-mirror.com/xet-bridge-us/signed-file?Expires=123'
    );

    const resLoop = evaluateRewriteLegacy(
      sections.Rewrite,
      'https://cas-bridge.xethub.hf-mirror.com/xet-bridge-us/signed-file'
    );
    assert.equal(resLoop.matched, false);
  });
});
