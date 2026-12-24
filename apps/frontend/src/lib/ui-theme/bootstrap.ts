/**
 * Inline bootstrap script injected into <head> before first paint.
 * Restores the persisted theme so pages do not flash the default palette
 * and works without waiting for React hydration.
 */
import { PREDEFINED_THEMES } from './predefined';
import { DEFAULT_THEME_ID, PALETTE_VAR_NAMES, CHART_VAR_NAMES } from './types';

export function getThemeBootstrapScript(): string {
  const predefinedIds = PREDEFINED_THEMES.map((theme) => theme.id);
  const predefinedModes = Object.fromEntries(PREDEFINED_THEMES.map((theme) => [theme.id, theme.mode]));
  const varNames = [...Object.values(PALETTE_VAR_NAMES), ...CHART_VAR_NAMES];
  return `(function(){try{
var root=document.documentElement;
var prefsKey='feasibilityadvisor.ui.theme-preferences.v1';
var customKey='feasibilityadvisor.ui.custom-themes.v1';
var ids=${JSON.stringify(predefinedIds)};
var modes=${JSON.stringify(predefinedModes)};
var defaultId=${JSON.stringify(DEFAULT_THEME_ID)};
var varNames=${JSON.stringify(varNames)};
var scope=location.pathname.indexOf('/admin')===0?'admin':'workspace';
var prefs=null;try{prefs=JSON.parse(localStorage.getItem(prefsKey)||'null');}catch(e){}
var sel=(prefs&&typeof prefs==='object'&&prefs[scope])||{kind:'predefined',id:defaultId};
var hex=/^#[0-9a-f]{6}$/i;
function setMode(mode){var m=mode==='dark'?'dark':'light';root.setAttribute('data-theme-mode',m);root.style.colorScheme=m;}
if(sel.kind==='predefined'&&ids.indexOf(sel.id)!==-1){
root.setAttribute('data-theme',sel.id);
for(var i=0;i<varNames.length;i++){root.style.removeProperty(varNames[i]);}
setMode(modes[sel.id]);
}else if(sel.kind==='custom'&&typeof sel.id==='string'&&sel.id.indexOf('custom-')===0){
var list=null;try{list=JSON.parse(localStorage.getItem(customKey)||'null');}catch(e){}
var match=null;
if(Array.isArray(list)){for(var j=0;j<list.length;j++){if(list[j]&&list[j].id===sel.id&&list[j].palette){match=list[j];break;}}}
if(match&&match.palette){
root.setAttribute('data-theme',sel.id);
var palette=match.palette;
var keys=${JSON.stringify(Object.keys(PALETTE_VAR_NAMES))};
var names=${JSON.stringify(Object.values(PALETTE_VAR_NAMES))};
for(var k=0;k<keys.length;k++){var v=palette[keys[k]];if(typeof v==='string'&&hex.test(v)){root.style.setProperty(names[k],v);}}
if(Array.isArray(palette.chart)){for(var c=0;c<5;c++){var cv=palette.chart[c];if(typeof cv==='string'&&hex.test(cv)){root.style.setProperty('--chart-'+(c+1),cv);}}}
root.setAttribute('data-theme-mode',match.mode==='dark'?'dark':'light');
root.style.colorScheme=match.mode==='dark'?'dark':'light';
}else{root.setAttribute('data-theme',defaultId);setMode(modes[defaultId]);}
}else{root.setAttribute('data-theme',defaultId);setMode(modes[defaultId]);}
root.setAttribute('data-theme-scope',scope);
}catch(e){}})();`;
}
