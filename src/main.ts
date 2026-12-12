import { DublinScene, type CityLook } from "./dublin/DublinScene";
import { comparisonView } from "./dublin/comparison";
import { liffeyStops } from "./dublin/liffeyTour";
import { heightDescription } from "./dublin/feature";
import type { CameraView } from "./shared/types";

const el = (id: string) => document.getElementById(id)!;
const button = (id: string) => el(id) as HTMLButtonElement;
const input = (id: string) => el(id) as HTMLInputElement;
const message = el("message");
const feedback = message.querySelector("span")!;
const presets: [string, CameraView][] = [
  ["Riverside",{lon:-6.247,lat:53.346,height:170,heading:285,pitch:-10}],
  ["City overview",comparisonView(0)],
  ["The Liffey",liffeyStops[2].camera],
  ["Trinity",{lon:-6.257,lat:53.3397,height:500,heading:0,pitch:-45}],
  ["North city",{lon:-6.26,lat:53.351,height:600,heading:0,pitch:-45}]
];
const looks: CityLook[] = ["day","dusk","night","model"];
const hash = new URLSearchParams(location.hash.slice(1));
function sharedView():CameraView|null{
  const parts=hash.get("view")?.split(",").map(Number);
  if(!parts || parts.length!==5 || !parts.every(Number.isFinite))return null;
  const [lon,lat,height,heading,pitch]=parts;
  if(lon< -6.4||lon> -6.1||lat<53.2||lat>53.5||height<1||height>15000||Math.abs(heading)>360||Math.abs(pitch)>90)return null;
  return {lon,lat,height,heading,pitch};
}
const initial=sharedView();
let look=looks.find(item=>item===hash.get("look"))??"day";
let stop=0;
let city:DublinScene;
let ready=false;
let noticeTimer:number;
function notify(text:string,recovery?:"retry"|"reload"){
  window.clearTimeout(noticeTimer);
  feedback.textContent=text;
  message.hidden=false;
  button("retry").hidden=!recovery;
  button("retry").textContent=recovery==="reload"?"Reload":"Retry tiles";
  button("retry").onclick=()=>{
    if(recovery==="reload")location.reload();
    else {message.hidden=true;city.retry()}
  };
  if(!recovery&&ready)noticeTimer=window.setTimeout(()=>message.hidden=true,3200);
}
function panel(id=""){
  for(const name of ["river","inspect","settings"])el(name).hidden=name!==id;
  button("tour").setAttribute("aria-expanded",String(id==="river"));
  button("style").setAttribute("aria-expanded",String(id==="settings"));
  city?.setTourStop(id==="river"?liffeyStops[stop]:null);
}
function active(index=-1){
  Array.from(el("presets").children).forEach((b,i)=>b.setAttribute("aria-pressed",String(index===i)));
  button("orbit").setAttribute("aria-pressed","false");
}
function visit(index:number){
  stop=(index+liffeyStops.length)%liffeyStops.length;
  const place=liffeyStops[stop];
  panel("river");
  active();
  el("counter").textContent="LIFFEY TOUR  /  "+(stop+1)+" OF "+liffeyStops.length;
  el("landmark").textContent=place.title;
  el("description").textContent=place.summary;
  (el("inventory") as HTMLAnchorElement).href=place.sourceUrl;
  city.flyTo(place.camera);
}
function lighting(value:CityLook){
  look=value;
  city.setLook(look);
  Array.from(el("looks").children).forEach((b,i)=>b.setAttribute("aria-pressed",String(looks[i]===look)));
}
function boot(){
  city=new DublinScene(el("map"),{id:"dublin-core",version:"2026-10-24-atlas-city-ground-routing-v6",tilesetUrl:"./scene/tileset.json"},initial??presets[0][1],{
    onStats(stats){
      if(!ready && stats.visibleTiles>0){
        ready=true;
        if(button("retry").hidden)message.hidden=true;
      }
    },
    onSelect(item){
      panel("inspect");
      el("name").textContent=item.title;
      el("feature").textContent=item.properties.REG_NO?"NIAH record "+item.properties.REG_NO:heightDescription(item.properties);
      el("point").textContent=[item.lat.toFixed(5),item.lon.toFixed(5)].join(", ");
    },
    onNavigate(){active()},
    onError(text,recovery){notify(text,recovery??"retry")}
  });
  presets.forEach(([title,view],index)=>{
    const b=document.createElement("button");
    b.textContent=title;
    b.onclick=()=>{panel();active(index);city.flyTo(view)};
    el("presets").append(b);
  });
  active(initial?-1:0);
  button("tour").onclick=()=>el("river").hidden?visit(stop):panel();
  button("style").onclick=()=>panel(el("settings").hidden?"settings":"");
  button("back").onclick=()=>visit(stop-1);
  button("next").onclick=()=>visit(stop+1);
  button("close").onclick=()=>panel();
  button("orbit").onclick=()=>{
    panel();
    if(city.reducedMotion){notify("Orbit is off while reduced motion is enabled.");return}
    button("orbit").setAttribute("aria-pressed",String(city.orbit()));
  };
  window.addEventListener("keydown",event=>{if(event.key==="Escape")panel()});
  Array.from(el("looks").children).forEach((b,i)=>b.addEventListener("click",()=>lighting(looks[i])));
  lighting(look);
  for(const [id,set] of Object.entries({
    windows:(v:boolean)=>city.setWindows(v),
    effects:(v:boolean)=>city.setEffects(v),
    detail:(v:boolean)=>city.setCorridor(v)
  })){
    const control=input(id);
    control.checked=hash.get(id)!=="0";
    control.onchange=()=>set(control.checked);
    set(control.checked);
  }
  button("share").onclick=async()=>{
    const {lon,lat,height,heading,pitch}=city.getView();
    const params=new URLSearchParams({view:[lon,lat,height,heading,pitch].map(v=>v.toFixed(6)).join(","),look});
    for(const id of ["windows","effects","detail"])if(!input(id).checked)params.set(id,"0");
    const link=new URL("./",document.baseURI);
    link.hash=params.toString();
    history.replaceState(null,"",link);
    try { await navigator.clipboard.writeText(link.href);notify("View link copied.") }
    catch { notify("Copy the view link from the address bar.") }
  };
}
try {boot()} catch(error){
  console.error(error);
  notify("Dublin needs WebGL 2. Try the light version or reload.","reload");
}
