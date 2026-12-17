import { createHash } from 'node:crypto';
import { readFile, mkdir, writeFile, copyFile } from 'node:fs/promises';

const load = name => readFile(new URL('../' + name,import.meta.url));
const modules = ['random.js','public/catalog.js','content.js','public/frontier-map.js','frontier.js','uno.js','engine.js','room-shared.js','worker/index.js'];
const source = await Promise.all(modules.map(async name => {
  const contents = await load(name);
  return String(contents).replace(/^import .+;\r?\n/gm,'').replace(/^export (?=(?:async )?(?:class|function|const) )/gm,'');
}));
const browserFiles = await Promise.all(['catalog.js','frontier-map.js','canvas.js','app.js'].map(async name => String(await load('public/' + name))));
const browserScript = browserFiles.map(code => code.replace(/^import .+;\r?\n/gm,'').replace(/^export /gm,'')).join('\n\n').replace(/<\/script/gi,'<\\/script');
const browserHash = createHash('sha256').update(browserScript).digest('base64');
const css = String(await load('public/style.css'));
const logo = (await load('public/favicon.svg')).toString('base64');
const assets = {};
for (const [file,mime] of Object.entries({
  'index.html':'text/html','app.js':'text/javascript','catalog.js':'text/javascript','canvas.js':'text/javascript',
  'style.css':'text/css','uno.svg':'image/svg+xml','frontera.svg':'image/svg+xml','frontier-map.js':'text/javascript','favicon.svg':'image/svg+xml','bingo.svg':'image/svg+xml','hero.webp':'image/webp',
  ...Object.fromEntries(['media','infiltrado','impostor','dibujo','prefieres','probable','verdades','conexion','juicio','tribunal'].map(name=>[name+'.webp','image/webp'])),
})) {
  const bytes = await load('public/' + file);
  const binary = mime === 'image/webp';
  let body = bytes.toString(binary ? 'base64' : 'utf8');
  if (file === 'index.html') {
    body = body.replace('<html lang="es">','<html lang="es" data-transport="poll">')
      .replace('href="/favicon.svg"','href="data:image/svg+xml;base64,' + logo + '"')
      .replace('<link rel="stylesheet" href="/style.css">','<style>' + css + '</style>')
      .replace('<script type="module" src="/app.js"></script>',() => '<script type="module">' + browserScript + '</script>');
  }
  assets['/' + file] = { mime,binary,body,...(file === 'index.html' ? {browserHash} : {}) };
}
const dist = new URL('../dist/',import.meta.url);
await Promise.all([mkdir(new URL('server/',dist),{ recursive:true }),mkdir(new URL('.openai/',dist),{ recursive:true })]);
await writeFile(new URL('server/index.js',dist),'const ASSETS = ' + JSON.stringify(assets) + ';\n' + source.join('\n\n'));
await copyFile(new URL('../.openai/hosting.json',import.meta.url),new URL('.openai/hosting.json',dist));
