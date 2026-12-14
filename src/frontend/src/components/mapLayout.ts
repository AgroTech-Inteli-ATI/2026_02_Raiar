export type Point = [number,number];
export type Area = {id:number;corners:Point[]};

export function rectangle(a:Point,b:Point):Point[] {
  const left=Math.min(a[0],b[0]),right=Math.max(a[0],b[0]);
  const top=Math.min(a[1],b[1]),bottom=Math.max(a[1],b[1]);
  return [[left,top],[right,top],[right,bottom],[left,bottom]];
}

export function cameraBounds(cameras:{corners:Point[]}[],padding=2):Point[] | null {
  const points=cameras.flatMap(camera=>camera.corners);
  if(!points.length)return null;
  return rectangle([Math.min(...points.map(p=>p[0]))-padding,Math.min(...points.map(p=>p[1]))-padding],
    [Math.max(...points.map(p=>p[0]))+padding,Math.max(...points.map(p=>p[1]))+padding]);
}

export function contains(area:Area,[x,y]:Point):boolean {
  const xs=area.corners.map(p=>p[0]),ys=area.corners.map(p=>p[1]);
  return x>=Math.min(...xs) && x<=Math.max(...xs) && y>=Math.min(...ys) && y<=Math.max(...ys);
}

export function overlaps(corners:Point[],areas:Area[],exceptId?:number):boolean {
  const xs=corners.map(p=>p[0]),ys=corners.map(p=>p[1]);
  const left=Math.min(...xs),right=Math.max(...xs),top=Math.min(...ys),bottom=Math.max(...ys);
  return areas.some(area=>{
    if(area.id===exceptId)return false;
    const ax=area.corners.map(p=>p[0]),ay=area.corners.map(p=>p[1]);
    return left<Math.max(...ax) && right>Math.min(...ax) && top<Math.max(...ay) && bottom>Math.min(...ay);
  });
}

export function scaleFromCenter(corners:Point[],factor:number):Point[] {
  const cx=corners.reduce((sum,p)=>sum+p[0],0)/corners.length;
  const cy=corners.reduce((sum,p)=>sum+p[1],0)/corners.length;
  return corners.map(([x,y])=>[cx+(x-cx)*factor,cy+(y-cy)*factor]);
}
