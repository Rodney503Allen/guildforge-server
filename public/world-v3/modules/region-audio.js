export function createRegionAudio({havenAt,surface,baseTypes}) {
// World V3 regional soundtrack: reuse the shared audio manager and settings.
const regionMusicKnown = new Set(['coastallowlands','greenreachwilds','blackfenmarsh','easternhighlands','stormboundpeaks']);
const regionMusicAvailability = new Map();
let regionMusicName = null, regionMusicGeneration = 0;
const regionAudioReady = window.GFAudio ? Promise.resolve(window.GFAudio) : new Promise((resolve,reject)=>{
  const script=document.createElement('script');
  script.src='/audioManager.js';
  script.onload=()=>window.GFAudio ? resolve(window.GFAudio) : reject(new Error('Audio manager unavailable'));
  script.onerror=()=>reject(new Error('Could not load audioManager.js'));
  document.head.appendChild(script);
});
regionAudioReady.catch(e=>console.warn('[World V3 music]',e));
async function updateRegionMusic(r){
  if(!r || r.name===regionMusicName)return;
  regionMusicName=r.name;
  const generation=++regionMusicGeneration;
  try{
    const audio=await regionAudioReady;
    if(generation!==regionMusicGeneration)return;
    const musicRegion=({1:'Coastal Lowlands',3:'Blackfen Marsh'})[r.id]||r.name;
    const key=audio.regionNameToMusicKey(musicRegion);
    if(!regionMusicKnown.has(key)){
      if(!regionMusicAvailability.has(key))regionMusicAvailability.set(key,fetch('/music/'+key+'.ogg',{method:'HEAD'}).then(res=>res.ok && /^(audio\/|application\/ogg|application\/octet-stream)/i.test(res.headers.get('content-type')||'')).catch(()=>false));
      const exists=await regionMusicAvailability.get(key);
      if(generation!==regionMusicGeneration)return;
      if(!exists){console.warn('[World V3 music] No regional track:',key);return;}
    }
    await audio.playRegionMusic(musicRegion,{crossfadeMs:3000});
  }catch(e){console.warn('[World V3 music]',e);}
}
// Independent environmental ambience, using the shared audio settings.
let ambienceKey = null, ambienceGeneration = 0;
function environmentKey(px,py,r){
  if(havenAt(px,py))return 'town';
  if(!r)return null;
  const mark=surface(px,py);
  const terrain=mark?.kind==='road' ? baseTypes[r.id] : (mark?.type || baseTypes[r.id]);
  if(terrain==='forest'||terrain==='snow_forest'||terrain==='snowy_forest'||(r.id===8&&terrain==='snow'))return 'forest';
  if(terrain==='mountain'||terrain==='snow'||terrain==='ice')return 'mountain';
  if(terrain==='swamp')return 'swamp';
  return 'plains';
}
async function updateEnvironment(px,py,r){
  const key=environmentKey(px,py,r);
  if(key===ambienceKey)return;
  ambienceKey=key;
  const generation=++ambienceGeneration;
  try{
    const audio=await regionAudioReady;
    if(generation!==ambienceGeneration)return;
    if(key)await audio.playTerrainAmbience(key,{crossfadeMs:3000});
    else await audio.stopAmbience(3000);
  }catch(e){console.warn('[World V3 ambience]',e);}
}

return {regionAudioReady,updateRegionMusic,updateEnvironment};
}
