import { runSeoAudit } from '../src/audit/index.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { menuState } from '../src/cli/menu-state.js';
import { runGuiFlow } from '../src/cli/gui.js';
import { installAgentSkill } from '../src/cli/skill-install.js';

test('menu checks skill, MCP and generated output independently', async t => {
  const root = await mkdtemp(join(tmpdir(),'seo-state-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const state = () => menuState({help:false}, undefined, root, root);
  assert.equal((await state()).agent,'Install AI Agent Skill & MCP Config');
  const {skillPath} = await installAgentSkill({cwd:root});
  await writeFile(skillPath,'custom');
  await installAgentSkill({cwd:root,preserveExisting:true});
  assert.equal(await readFile(skillPath,'utf8'),'custom');
  assert.equal((await state()).agent,'Show MCP configuration');
  await mkdir(join(root,'.codex'));
  await writeFile(join(root,'.codex/config.toml'),'[mcp_servers.ngx-seo-kit]\ncommand = "npx"');
  assert.equal((await state()).agent,undefined);
  await rm(skillPath);
  assert.equal((await state()).agent,'Install AI Agent Skill');
  await mkdir(join(root,'src'));
  await writeFile(join(root,'src/index.html'),'<!-- ngx-seo-kit:google-tag:start --><meta property="og:title">');
  assert.equal((await state()).analytics,'Manage Google Analytics');
  assert.equal((await state()).metadata,'Edit Open Graph & Schema');
});

test('Webquirer stays open after actions and errors, refreshes state and exits explicitly', async t => {
  const root = await mkdtemp(join(tmpdir(),'seo-gui-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const output = join(root,'map.xml');
  const config = join(root,'seo.config.cjs');
  await writeFile(config,"module.exports={siteUrl:'https://example.org',sitemap:{routes:['/']}}");
  let ready!: (url:string)=>void;
  const opened = new Promise<string>(resolve=>{ready=resolve;});
  const actions:string[] = [];
  const session = runGuiFlow({help:false,output}, undefined, async (command, answers)=>{
    actions.push(command);
    if(command==='generate') await writeFile(output,'<urlset/>');
    if(command==='audit') {
      if(answers.auditUrl) throw Error('Audit failed');
      return runSeoAudit({dir:root});
    }
    if(command==='status') assert.equal(answers.auditUrl,undefined);
  },config,{open:false,onOpen:ready});
  const api = (await Promise.race([opened,session.then(()=>{throw Error('Session closed');})])).replace('/s/','/api/sessions/');
  async function submit(data:Record<string,string>) {
    const result = await fetch(api+'/answers',{method:'POST',body:JSON.stringify(data)});
    assert.equal(result.status,200);
    return result.json();
  }
  try {
    const menu = await submit({action:'generate'});
    assert.equal(menu.done,false);
    assert.equal(menu.form.questions[0].choices[0].name,'Regenerate SEO files');
    const audit = await submit({action:'audit'});
    assert.equal(audit.form.questions[0].default,'https://example.org');
    const retry = await submit({auditUrl:'https://example.org'});
    assert.match(retry.form.questions[0].message,/Audit failed/);
    assert.equal((await submit({action:'status'})).done,false);
    assert.deepEqual(actions,['generate','audit','status']);
    await writeFile(join(root,'index.html'),'<html><head></head><body>Hello</body></html>');
    await submit({action:'audit'});
    const results = await submit({auditUrl:''});
    assert.equal(results.done,false);
    assert.match(results.form.title,/SEO audit .*\d+\/100.*Grade/);
    const overview = results.form.questions[0];
    assert.equal(overview.name,'auditView');
    assert.match(overview.message,/findings/);
    assert.ok(overview.choices.length > 10);
    const detail = await submit({auditView:'finding-0'});
    assert.match(detail.form.questions[0].choices[1].description,/Fix: /);
    const back = await submit({auditView:'overview'});
    assert.equal(back.form.title,results.form.title);
    const main = await submit({auditView:'menu'});
    assert.equal(main.form.questions[0].name,'action');
    assert.equal(actions.filter(a=>a==='audit').length,2);
    assert.equal((await submit({action:'exit'})).done,true);
    await session;
  } finally {
    await fetch(api+'/cancel',{method:'POST'}).catch(()=>{});
    await session.catch(()=>{});
  }
});
