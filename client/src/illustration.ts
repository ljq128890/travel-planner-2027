// 本地矢量插图，离线预览也不需要加载外部字体或图片。
import { h } from 'vue';

export function panorama() {
  const windows = Array.from({ length: 31 }, (_, i) =>
    h('rect', { x: 335 + i * 16, y: 119, width: 10, height: 6, rx: 1.5, fill: '#255457' }));
  const skyline = [27,42,33,59,50,37,78,46,32,53,36,31,68,41,36,24].map((height,i) =>
    h('rect', { x: 470 + i * 14, y: 119-height, width: 12, height, rx: 1.5 }));
  function path(d:string, fill:string, stroke?:string) { return h('path',{ d, fill, stroke }); }
  return h('svg', { class:'panorama', viewBox:'0 0 800 180', preserveAspectRatio:'xMaxYMax meet', 'aria-hidden':true }, [
    h('circle',{cx:425,cy:78,r:44,fill:'#ffd78c'}),
    path('M185 48h124q-2-8-19-6q-12-22-34-4q-20-4-24 5zM556 25h112q-20-5-31-5q-12-19-33-1z', '#fffef6'),
    path('M30 162L242 89L270 92L352 55L460 106L545 78L705 103L800 42V180H0Z','#beded3'),
    h('g',{fill:'#91c4ba'},skyline),
    path('M549 103l8-74 4-18 6 92M636 103l7-66 4 66','#79b5ad'),
    path('M40 165Q210 90 300 104T467 110Q560 93 685 110L800 76V180H0Z','#91c8b8'),
    path('M0 180Q235 90 358 118L535 153L800 145V180Z','#5ca798'),
    path('M0 180Q120 137 231 142T533 147L800 132V180Z','#c4e6db'),
    path('M223 155h87m-13 6h80m-18 8h137m-26-16h92','none','#fff'),
    h('g',{transform:'rotate(-3 478 128)'},[
      path('M216 136H820V144H216Z M365 141h12v39h-12z M508 141h12v39h-12z M651 141h12v39h-12z','#32796f'),
      path('M257 133Q276 114 317 114H810V134H265Z','#fffef4'),
      path('M261 131Q284 115 315 116L298 125L273 131Z','#174748'),
      path('M280 132L328 128H811V132Z','#15947d'),
      path('M290 133H810V136H281Z','#214b49'),
      ...windows,
      ...[410,570,730].map(x=>h('rect',{x,y:114,width:3,height:20,fill:'#759790'})),
    ]),
    path('M0 180Q159 166 207 143Q255 127 338 180Z M510 180Q644 159 691 124T801 99V180Z','#237e6d'),
    ...[164,187,204,227,675,695,712,730,757,784].map((x,i)=>h('path',{transform:'translate('+x+' '+(x<300?161:154-(x-675)*.26)+') scale('+(0.5+i%4*.2)+')',d:'M0 -46L-10 -19H-6L-14 0H14L6 -19H10Z',fill:i%2?'#116453':'#338c76'})),
    path('M0 180Q159 143 285 180M593 180L800 128V180Z','#145949'),
    h('path',{d:'M296 84Q360 16 478 34',fill:'none',stroke:'#468e82','stroke-width':1.5,'stroke-dasharray':'4 5'}),
    path('M469 29l11 2 17-11 5 1-11 12 15 4q4 3-1 4l-17-2-13 9-4-1 7-10-8-2-4-7z','#226d61'),
  ]);
}

const paths = {
  bus:'M5 17V6Q5 3 8 3H16Q19 3 19 6V17Q19 19 17 19H7Q5 19 5 17ZM5 12H19M8 15H9M15 15H16M7 19V21M17 19V21M5 7H19',
  rail:'M5 15V6Q5 3 12 3T19 6V15Q19 18 16 18H8Q5 18 5 15ZM5 11H19M12 5V11M8 15H9M15 15H16M9 18L6 21M15 18L18 21',
  flight:'M10 14L3 18L2 15L9 9V4Q12 -1 13 4V9L21 15L20 18L13 14V19L15 21H8L10 19Z',
  walk:'M11 6A2 2 0 1 0 11 2A2 2 0 1 0 11 6M5 13L8 9L13 8L16 12H20M12 9L10 14L16 17V22M10 14L8 19L4 21',
  taxi:'M3 17V12L6 6H18L21 12V17H3ZM3 12H21M6 15H7M17 15H18M6 17V20M18 17V20M10 3H14',
  search:'M18 10A7 7 0 1 1 4 10A7 7 0 1 1 18 10M16 15L22 21',
  brand:'M3 18L10 5Q12 2 14 5L21 18Q22 22 18 20L12 16L6 20Q2 22 3 18Z',
  compare:'M4 8H20L16 4M20 16H4L8 20',
  reset:'M4 10A8 8 0 1 1 6 17M4 4V10H10',
  settings:'M3 6H9M13 6H21M3 17H14M18 17H21M9 4H13V8H9ZM14 15H18V19H14Z',
};
export function icon(name:keyof typeof paths | 'metro') {
  return h('svg',{width:18,height:18,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',
    'stroke-width':1.8,'stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':true},
    [h('path',{d:paths[name==='metro'?'rail':name]})]);
}
