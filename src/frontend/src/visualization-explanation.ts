import { drawingFonts } from "./drawing-fonts";
import { COLOUR_STYLES, ownStyles, pictureStyles, plainColours } from "./svg-styles";
import { drawWhole } from "./whole-picture";
import { type LlmImage } from "./llm";

export interface VisualizationDraft {id:string;title:string;dataset:string;image:LlmImage;prompt:string;width:number;height:number;}
export interface VisualizationTarget {element:HTMLElement;title:string;svgCount?:number;/** Round LM-C352: only these of what the element holds, one of several parts under headings of their own. */part?:readonly Element[];}
export function visualizationPrompt(title:string,dataset:string):string {
  return "Explain this process-mining visualization: "+title+".\nDataset: "+dataset+".\nDescribe the structure, displayed metrics and any visible patterns. Distinguish what the image shows from conclusions that need more data.";
}
export function visualizationSize(width:number,height:number):{width:number;height:number;scale:number} {
  if(!Number.isFinite(width)||!Number.isFinite(height)||width<=0||height<=0)throw new Error("The selected view has no visible size.");
  const scale=Math.min(1,1600/Math.max(width,height),Math.sqrt(4000000/(width*height)));
  return {width:Math.max(1,Math.round(width*scale)),height:Math.max(1,Math.round(height*scale)),scale};
}
export function visualizationRasterDimensions(width:number,height:number):{width:number;height:number;scale:number}{
  if(!Number.isFinite(width)||!Number.isFinite(height)||width<=0||height<=0)throw new Error("The selected view has no visible size.");
  const w=Math.ceil(width),h=Math.ceil(height);
  if(w>32767||h>32767||w*h>32000000)throw new Error("This view is too large for a reliable local image export (32 million pixels or 32767 pixels on one side). Reduce the displayed view or export its data instead.");
  return{width:w,height:h,scale:1};
}
/** Round LM-C351: a saved picture has twice the pixels of the screen, so it stays sharp on a slide or in print, as far as every browser can paint it. */
export function downloadScale(width:number,height:number):number{return Math.max(1,Math.min(2,Math.sqrt(16000000/(width*height)),32767/Math.max(width,height)));}
/** The margin around a saved picture, in pixels of the screen. */
export const PICTURE_MARGIN=20;
/** What the controls above a diagram say (which steps, which numbers) stays in a saved picture as plain words; the controls themselves go. */
export const PICTURE_CONTROLS=".map-controls button, .map-controls .map-mode, .map-controls .threshold";
export function visualizationTargets(root:HTMLElement):VisualizationTarget[] {
  const candidates=Array.from(root.querySelectorAll<HTMLElement>(".panel")).filter(element=>{
    const box=element.getBoundingClientRect();return box.width>0&&box.height>0&&!!element.querySelector("svg,canvas,table")&&!element.closest(".ask-model-panel");
  });
  return candidates.filter(element=>!candidates.some(child=>child!==element&&element.contains(child))).flatMap(element=>[{element,title:element.querySelector("h2,h3")?.textContent?.trim()||"Process visualization",svgCount:element.querySelectorAll("svg").length},...partsOf(element)]);
}
/** What is looked at rather than read. */
const SHOWS="svg,canvas,table,.timing-buckets";
/** Round LM-C352: the parts of a long panel, each from its own heading to the next: "How long cases take" on Timing holds eight, and a picture was four screens long. None where the panel is one thing. */
export function partsOf(panel:HTMLElement):VisualizationTarget[]{
  const starts:{at:number;title:string}[]=[],held=[...panel.children];
  held.forEach((child,at)=>{const heading=(child.matches("h3")?[child]:[...child.querySelectorAll("h3")]).find(own=>own.getClientRects().length>0);if(heading&&!heading.closest("details:not([open])"))starts.push({at,title:heading.textContent?.trim()||""});});
  if(starts.length<2)return [];
  const first=panel.querySelector("h2")?.textContent?.trim();
  if(first&&held.slice(0,starts[0].at).some(own=>own.matches(SHOWS)||own.querySelector(SHOWS)))starts.unshift({at:0,title:`${first}, the first part`});
  return starts.map(({at,title},index)=>{const part=held.slice(at,starts[index+1]?.at);return {element:panel,title,part,svgCount:part.reduce((count,own)=>count+(own.matches("svg")?1:own.querySelectorAll("svg").length),0)};}).filter(({title,part})=>title&&part.some(own=>own.getBoundingClientRect().height>0));
}
/** Keep discovery attached when navigation replaces main; style changes refresh once. */
export function watchVisualizationTargets(onChange:(targets:VisualizationTarget[])=>void,onRootChange:()=>void):()=>void{
  let root:HTMLElement|null=null,attached=false;
  const refresh=()=>onChange(root?.isConnected?visualizationTargets(root):[]),observer=new MutationObserver(refresh);
  const attach=()=>{const next=document.querySelector<HTMLElement>("main");if(attached&&next===root)return;attached=true;observer.disconnect();onRootChange();root=next;if(root)observer.observe(root,{childList:true,subtree:true,attributes:true,attributeFilter:["class","style","hidden"]});refresh();};
  const navigation=new MutationObserver(attach);navigation.observe(document.body,{childList:true,subtree:true});attach();window.addEventListener("resize",refresh);
  return()=>{navigation.disconnect();observer.disconnect();window.removeEventListener("resize",refresh);};
}
/** Controls hidden from captured images (they keep their space so the layout does not shift). */
export const VISUALIZATION_CHROME=".map-hint, [data-export-ignore], .map-controls button:not(.active):not([aria-pressed=\"true\"]), .map-controls input, .map-controls select";
/** Round LM-C352: what only the page can do is no part of a saved picture: a table of ten rows had forty buttons beside its figures. What is set (the period, the sort order) and names that can be clicked stay. */
export const PICTURE_ACTIONS='button.btn-ghost:not(.work-period-on, [aria-pressed="true"], .resource-sort, .social-network-name), button.btn-open, button.button, label.btn-ghost, label.btn-open, .table-export, .target-add, .in-short-keep, .attribute-breakdown-over-time, .attribute-breakdown-tools, .timing-overview > .link-button, .dfg-options, .case-columns, .case-toggle, .case-search, .with-mouse, .with-finger, .dotted-raster-note, details.advanced:not([open])';
/** Settings that are not made: a box without its tick, a target nobody set. What is set stays, as plain words. */
export function plainSettings(view:HTMLElement):void{
  for(const box of view.querySelectorAll<HTMLInputElement>('label input[type="checkbox"], label input[type="radio"]'))if(!box.checked)box.closest("label")!.style.display="none";
  for(const amount of view.querySelectorAll<HTMLInputElement>(".target-control .target-amount"))if(!amount.value)amount.closest<HTMLElement>(".target-control")!.style.display="none";
  for(const choice of view.querySelectorAll<HTMLSelectElement>("select"))if(!choice.value&&/^(nothing|pick a )/.test(choice.selectedOptions[0]?.text??""))(choice.closest("label")??choice).style.display="none";
  for(const field of view.querySelectorAll<HTMLElement>("button.work-period-on")){field.style.border="0";field.style.background="none";field.style.paddingLeft="0";}
  // Round LM-C354: the renderer paints the words of a field lower than the browser does and cuts them off there.
  for(const field of view.querySelectorAll<HTMLSelectElement|HTMLInputElement>('select, input[type="number"], input[type="text"], input[type="date"]')){
    const words=settingWords(field);if(!words)continue;
    const plain=field.ownerDocument.createElement("span"),{font,color}=field.ownerDocument.defaultView!.getComputedStyle(field);
    plain.textContent=words;plain.style.font=font;plain.style.color=color;plain.style.whiteSpace="nowrap";field.replaceWith(plain);
  }
}
/** What a field says: the choice that is shown, or what was typed. */
export function settingWords(field:Pick<HTMLInputElement,"value">&{selectedOptions?:ArrayLike<{text:string}>}):string{return(field.selectedOptions?field.selectedOptions[0]?.text??"":field.value).trim();}
/** Once what moves in a view has come to rest. Round LM-C351: Chrome leaves the promise of an animation that ended out of sight open for good, and the picture of a long page was never done. */
export async function animationsOver(view:Element):Promise<void>{
  const moving=view.getAnimations({subtree:true}).filter(animation=>animation.playState!=="finished"&&Number.isFinite(animation.effect?.getComputedTiming().endTime));
  if(moving.length)await Promise.race([Promise.all(moving.map(animation=>animation.finished.catch(()=>{}))),new Promise(resolve=>setTimeout(resolve,1500))]);
}
/** What a view stands on: in the dark a picture was laid on the light page's paper, and its title and words could not be read. */
export function paperUnder(view:Element):string{
  for(let element:Element|null=view;element;element=element.parentElement){const colour=getComputedStyle(element).backgroundColor;if(colour&&colour!=="transparent"&&!/^rgba\([^)]*,\s*0\s*\)$/.test(colour))return plainColours(colour);}
  return "#f4f1e9";
}
/** The renderer knows no folded parts: it painted what they hold over what comes below them, and a number in place of their triangle. */
export function foldedAway(view:HTMLElement):void{
  for(const fold of view.querySelectorAll<HTMLDetailsElement>("details")){
    const [head,...rest]=fold.children as unknown as Iterable<HTMLElement>;
    if(head?.localName==="summary"){head.style.listStyle="none";if(!head.style.display&&head.ownerDocument.defaultView?.getComputedStyle(head).display==="list-item")head.style.display="block";}
    if(!fold.open)for(const part of head?.localName==="summary"?rest:fold.children as unknown as Iterable<HTMLElement>)part.style.display="none";
  }
}
/** A reference to a part of the same drawing, whatever page it was on. */
const localReference=(value:string)=>value.replace(/url\(["']?[^#)"']*#([^)"']+)["']?\)/g,"url(#$1)");
/** The drawings whose parts need no renderer: none that holds a canvas or other elements of a page. */
export function drawingsToCopy(view:Element):SVGSVGElement[]{return [...view.querySelectorAll<SVGSVGElement>("svg")].filter(drawing=>!drawing.parentElement?.closest("svg")&&!drawing.querySelector("foreignObject"));}
/** What a drawing holds, each part with the styles it needs of its own. */
function copiedDrawing(drawing:SVGSVGElement,stylesOf:(part:Element,style:CSSStyleDeclaration)=>Array<readonly [string,string]>,fonts:string):Element{
  const copy=drawing.cloneNode(true) as Element,parts=copy.querySelectorAll("*");
  drawing.querySelectorAll("*").forEach((part,index)=>{const own=stylesOf(part,getComputedStyle(part));if(own.length)parts[index].setAttribute("style",own.map(([name,value])=>`${name}:${localReference(value)}`).join(";"));else parts[index].removeAttribute("style");});
  if(fonts){const style=document.createElementNS("http://www.w3.org/2000/svg","style");style.textContent=fonts;copy.prepend(style);}
  return copy;
}
/** The LLM preview has a size budget; local downloads show the view as large as the screen does, in `pixels` per pixel of it. */
export async function renderVisualizationCanvas(target:VisualizationTarget,signal?:AbortSignal,forLlm=true):Promise<HTMLCanvasElement> {return(await paintVisualization(target,signal,forLlm)).canvas;}
export async function paintVisualization(target:VisualizationTarget,signal?:AbortSignal,forLlm=false):Promise<{canvas:HTMLCanvasElement;pixels:number}> {
  const check=()=>{if(signal?.aborted)throw new DOMException("Capture cancelled","AbortError");if(!target.element.isConnected||target.part?.some(own=>!own.isConnected))throw new Error("The visualization changed; select the current view again.");};
  check();await document.fonts.ready;check();
  await animationsOver(target.element);check();
  // Round LM-C352: the renderer reads all styles of every element it copies, and a chart of 4,500 dots took it 8 s. What a drawing holds is copied here, with the styles worked out below.
  const drawings=new Set(drawingsToCopy(target.element));
  const held=(element:Element)=>{const drawing=element.parentElement?.closest("svg");return !!drawing&&drawings.has(drawing);};
  const elements=[target.element,...target.element.querySelectorAll("*")].filter(element=>!held(element));
  // An element inside a drawing says only what it does not have of the one it is in.
  const drawn=new Map<Element,Map<string,string>>();
  const inDrawing=(element:Element,style:CSSStyleDeclaration)=>{const own=pictureStyles(element,style);drawn.set(element,own);return ownStyles(element,own,element.parentElement?drawn.get(element.parentElement):undefined);};
  const styles=elements.map(element=>{const style=getComputedStyle(element);return {opacity:style.opacity,transform:style.transform,svg:element instanceof SVGElement?element.localName==="svg"?Array.from(style).map(name=>[name,plainColours(style.getPropertyValue(name))] as const):inDrawing(element,style):null,mixed:element instanceof SVGElement?[]:COLOUR_STYLES.flatMap(name=>{const value=style.getPropertyValue?.(name);return value?.includes("color(")?[[name,plainColours(value)] as const]:[];})};});
  const fonts=new Map(await Promise.all([...drawings].map(async drawing=>[drawing,await drawingFonts(drawing)] as const)));check();
  const copies=new Map([...drawings].map(drawing=>{drawn.set(drawing,pictureStyles(drawing,getComputedStyle(drawing)));return [drawing,copiedDrawing(drawing,inDrawing,fonts.get(drawing)!)] as const;}));
  const box=target.element.getBoundingClientRect();if(!Number.isFinite(box.width)||!Number.isFinite(box.height)||box.width<=0||box.height<=0)throw new Error("The selected view has no visible size.");
  const size=forLlm?visualizationSize(box.width,box.height):visualizationRasterDimensions(box.width,box.height);
  const framed=(width:number,height:number)=>({width:Math.ceil(width)+2*PICTURE_MARGIN,height:Math.ceil(height)+2*PICTURE_MARGIN});
  const frame=framed(size.width,size.height);
  // html2canvas reads the size after the copy of the page is ready: without its controls the view can be lower.
  const leftOut=target.part&&new Set([...target.element.children].filter(child=>!target.part!.includes(child)));
  const options:{width?:number;height?:number;x?:number;y?:number;scale:number}=forLlm?{scale:size.scale}:{scale:downloadScale(frame.width,frame.height),...frame,x:-PICTURE_MARGIN,y:-PICTURE_MARGIN};
  const {default:render}=await import("html2canvas");check();
  const canvas=await render(target.element,Object.assign(options,{backgroundColor:paperUnder(target.element),logging:false,imageTimeout:10000,allowTaint:false,
    // The renderer copies the whole page first: what the other parts of it hold is left out, and the picture keeps its width.
    ignoreElements:(element:Element)=>{if(held(element))return true;const panel=element.parentElement?.closest(".panel");return !!panel&&!panel.contains(target.element)&&!target.element.contains(panel);},
    onclone:(_document:Document,element:HTMLElement)=>{
      // Round LM-C351: the copy has an element more for each ::before and ::after; counted along, every style after one went to its neighbour (a model's picture had no boxes).
      element.style.boxSizing="border-box";element.style.width=`${box.width}px`;
      for(const made of element.querySelectorAll<HTMLElement>("html2canvaspseudoelement"))for(const name of COLOUR_STYLES){const value=made.style.getPropertyValue(name);if(value.includes("color("))made.style.setProperty(name,plainColours(value));}
      [element,...element.querySelectorAll("*")].filter(node=>node.localName!=="html2canvaspseudoelement").forEach((node,index)=>{
        const captured=styles[index];if(!captured||!("style" in node))return;
        const styled=node as HTMLElement|SVGElement;
        // html2canvas paints box-shadow as a translucent fill over part of the box, so shadows are dropped from captures.
        if(node.localName==="svg"||!captured.svg){styled.style.animation="none";styled.style.transition="none";styled.style.boxShadow="none";styled.style.opacity=captured.opacity;styled.style.transform=captured.transform;}
        for(const [name,value] of captured.mixed)styled.style.setProperty(name,value);
        if(captured.svg)for(const [name,value] of captured.svg)styled.style.setProperty(name,localReference(value));
        if(leftOut?.has(elements[index]))styled.style.display="none";
        const copy=copies.get(elements[index] as SVGSVGElement);if(copy)node.replaceChildren(...copy.childNodes);
      });
      foldedAway(element);
      // Interactive chrome (zoom hints, sliders, mode buttons) is not part of the picture.
      element.querySelectorAll<HTMLElement>(VISUALIZATION_CHROME).forEach(node=>{if(forLlm)node.style.visibility="hidden";else node.style.display="none";});
      if(forLlm){if(leftOut){const left=element.getBoundingClientRect();options.scale=visualizationSize(left.width,left.height).scale;}return;}
      element.querySelectorAll<HTMLElement>(PICTURE_ACTIONS).forEach(node=>{node.style.display="none";});
      plainSettings(element);
      element.querySelectorAll<HTMLElement>(PICTURE_CONTROLS).forEach(node=>{node.style.border="0";node.style.background="none";node.style.padding="0";});
      drawWhole(element);
      const left=element.getBoundingClientRect();if(left.height>0){Object.assign(options,framed(left.width,left.height));options.scale=downloadScale(options.width!,options.height!);}
    }}));
  check();
  if(!forLlm&&(Math.abs(canvas.width-options.width!*options.scale)>1||Math.abs(canvas.height-options.height!*options.scale)>1))throw new Error("The browser could not render the complete view at its requested size. Reduce the displayed view and try again.");
  const pixels=canvas.getContext("2d")?.getImageData(0,0,canvas.width,canvas.height).data;
  if(!pixels||!pixels.some((value,index)=>value!==pixels[index%4]))throw new Error("The selected view rendered blank. Wait for its data and capture it again.");
  return {canvas,pixels:options.scale};
}
export async function captureVisualization(target:VisualizationTarget,dataset:string,signal?:AbortSignal):Promise<VisualizationDraft> {
  const canvas=await renderVisualizationCanvas(target,signal,true);
  const url=canvas.toDataURL("image/png"),data=url.split(",",2)[1];
  if(!data||data.length>2097152)throw new Error("The rendered image exceeds 1.5 MiB. Select a smaller view or reduce visible detail.");
  const name=target.title.replace(/[<>:"/\\|?*\u0000-\u001f]/g,"-")+".png";
  return {id:crypto.randomUUID(),title:target.title,dataset,image:{name,media_type:"image/png",data},prompt:visualizationPrompt(target.title,dataset),width:canvas.width,height:canvas.height};
}
