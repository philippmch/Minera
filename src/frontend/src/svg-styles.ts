// The styles a picture or a saved drawing needs of each element.
/** Inherited presentation properties: a child repeats one only where its value differs from its parent's. */
export const SVG_INHERITED_STYLES:readonly string[]=["fill","fill-opacity","fill-rule","stroke","stroke-width","stroke-opacity","stroke-dasharray","stroke-dashoffset","stroke-linecap","stroke-linejoin","stroke-miterlimit","marker-start","marker-mid","marker-end","paint-order","clip-rule","color","color-interpolation","color-interpolation-filters","visibility","font-family","font-size","font-style","font-weight","font-variant","font-stretch","font-kerning","font-feature-settings","font-variation-settings","letter-spacing","word-spacing","text-anchor","dominant-baseline","direction","writing-mode","white-space","shape-rendering","text-rendering","image-rendering"];
/** Non-inherited presentation properties: kept only where they differ from the element's default. */
export const SVG_OWN_STYLES:readonly string[]=["display","opacity","transform","transform-origin","transform-box","clip-path","mask","filter","mix-blend-mode","isolation","overflow","stop-color","stop-opacity","flood-color","flood-opacity","lighting-color","vector-effect","baseline-shift","alignment-baseline","text-decoration-line","text-decoration-color","text-decoration-style","unicode-bidi"];
/** The root's own box: its border and padding are part of the displayed size the export reproduces. */
export const SVG_ROOT_BOX_STYLES:readonly string[]=["box-sizing","padding-top","padding-right","padding-bottom","padding-left","border-top-width","border-right-width","border-bottom-width","border-left-width","border-top-style","border-right-style","border-bottom-style","border-left-style","border-top-color","border-right-color","border-bottom-color","border-left-color","border-top-left-radius","border-top-right-radius","border-bottom-right-radius","border-bottom-left-radius","background-color"];
/** Shapes whose size a style rule may set. */
export const SVG_SHAPE_STYLES:readonly string[]=["r","rx","ry"];
const INITIAL=new Set(["none","normal","auto","visible","inline","1","0px 0px","0px","view-box","solid","baseline","start","rgb(0, 0, 0)"]);
/** What a picture needs of an element inside a drawing: all of its 400 properties took a chart of 4,500 dots more than 7 seconds. */
export function pictureStyles(element:Element,style:CSSStyleDeclaration):Map<string,string>{
 const all=new Map<string,string>();
 for(const name of SVG_INHERITED_STYLES){const value=plainColours(style.getPropertyValue(name));all.set(name,value);}
 for(const name of [...SVG_OWN_STYLES,...SVG_SHAPE_STYLES]){const value=plainColours(style.getPropertyValue(name));if(!INITIAL.has(value)||element.hasAttribute(name))all.set(name,value);}
 return all;
}
/** Those an element has to say itself. `parent`: the styles of the element it is in; what it has of its parent is left out. */
export function ownStyles(element:Element,styles:ReadonlyMap<string,string>,parent:ReadonlyMap<string,string>|undefined):Array<readonly [string,string]>{
 return [...styles].filter(([name,value])=>!parent||parent.get(name)!==value||element.hasAttribute(name)||!SVG_INHERITED_STYLES.includes(name));
}

/** The properties of an element on the page that hold colours. */
export const COLOUR_STYLES:readonly string[]=["color","background-color","background-image","border-top-color","border-right-color","border-bottom-color","border-left-color","outline-color","text-decoration-color","-webkit-text-stroke-color"];
/** Round LM-C351: a mixed colour is computed as color(srgb …), which the picture's renderer does not know: the whole picture failed for it. */
export function plainColours(value:string):string{
 return value.replace(/color\(srgb\s+([\d.e+-]+)\s+([\d.e+-]+)\s+([\d.e+-]+)(?:\s*\/\s*([\d.e+-]+))?\s*\)/g,(_all,red:string,green:string,blue:string,alpha?:string)=>{
  const part=(share:string)=>Math.round(Math.min(1,Math.max(0,Number(share)))*255);
  return `rgba(${part(red)}, ${part(green)}, ${part(blue)}, ${alpha===undefined?1:Number(alpha)})`;
 });
}
