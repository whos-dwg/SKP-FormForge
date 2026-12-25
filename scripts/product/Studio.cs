// Deterministic offline studio. Model coordinates and lights are in millimetres.
using System.Text.Json;
using System.IO.Compression;
using System.Buffers.Binary;
using V=System.Numerics.Vector3;
using UV=System.Numerics.Vector2;
using static System.Numerics.Vector3;
using static System.MathF;
using static System.Math;
class Studio {
 record Part(string id,string material_group,int[] color,float[][] vertices,int[][] faces,float[] position,float[] rotation,string finish=null);
 // Bind this local specimen's paint swatches to the same material tiles as the SKP.
 static Dictionary<int,int> bindings=new();
 const float PI_2=MathF.PI/2;
 static bool poang,workshop,general;
 static Dictionary<int,V> flat=new();
 record Recipe(Part[] parts);
 struct Tri { public V a,e,f,n,x,y,z,c; public int id; public UV origin,u,v; }
 struct Box { public V lo,hi; public int l,r,start,end; }
 struct Hit { public float dist,u,v; public int i; }
 static Tri[] tris; static List<Box> build=new(); static Box[] nodes;
 static int Axis(V n){n=V.Abs(n);return n.X>n.Y&&n.X>n.Z?0:n.Y>n.Z?1:2;}
 static V unit(V a)=>a.LengthSquared()<1e-14f?UnitZ:Normalize(a);
 static V vec(float[] a)=>new(a[0],a[1],a[2]);
 static void Load(string file) {
  var recipe=JsonSerializer.Deserialize<Recipe>(File.ReadAllText(file));
  var grain=general?(File.Exists(file.Replace(".json","-grain.json"))?JsonSerializer.Deserialize<Dictionary<string,float[][][]>>(File.ReadAllText(file.Replace(".json","-grain.json"))):new()):JsonSerializer.Deserialize<Dictionary<string,float[][][]>>(File.ReadAllText(file=="before.json"?"before-grain.json":"final-grain.json"));
  bindings.Clear();
  List<Tri> list=new();
  foreach(var p in recipe.parts){
   int part=general?list.Count+1:int.Parse(p.id.Substring(5))+(p.id.StartsWith("rail_")?100:p.id.StartsWith("stud_")?200:0);
   if(general&&p.finish=="darkgrey"){
    bindings.Add(part,9);
   }else if(general&&p.finish?.StartsWith("blackash_")==true){
    bindings.Add(part,8);
   }else if(general&&p.finish?.StartsWith("cord_")==true){
    bindings.Add(part,p.finish=="cord_natural"?7:6);
   }else if(general&&file!="original.json"&&p.material_group is "炭黑布" or "黑色管材" or "編繩"){
    bindings.Add(part,p.material_group switch{"炭黑布"=>5,"黑色管材"=>-5,_=>-6});
   }else if(general||file=="original.json"){
    bindings.Add(part,-2);
    var tint=new V(p.color[0],p.color[1],p.color[2])/255;
    flat[part]=tint*tint;
   }else bindings.Add(part,(p.material_group,p.color) switch {
     ("樺木",_)=>4,("炭黑布",_)=>5,("五金",_)=>-4,("腳墊",_)=>-3,
     ("Wood",[223,198,156])=>4,("Upholstery",[37,36,40])=>5,
     ("Glides",_)=>-3,
     ("Hardware",_)=>-4,
     ("Wood",[173,134,89])=>0, ("Wood",[83,60,45])=>2,
     ("Upholstery",[105,122,109])=>1, ("Upholstery",[214,200,183])=>3,
     ("Underside",[74,68,61])=>-1,
     _=>throw new Exception("No material binding for "+p.id)
   });
   if(p.rotation.Any(x=>x!=0))throw new Exception("bake rotations first");
   var pts=p.vertices.Select(a=>vec(a)+vec(p.position)).ToArray();
   var sums=new Dictionary<V,V>();
   var uv=file=="original.json"?null:grain.GetValueOrDefault(p.id);
   if(p.material_group=="Wood" && uv?.Length!=p.faces.Length)throw new Exception("Missing grain map");
   int faceIndex=0;
   foreach(var f in p.faces){
    V a=pts[f[0]],b=pts[f[1]],c=pts[f[2]],n=Cross(b-a,c-a);
    foreach(int j in f)sums[pts[j]]=sums.GetValueOrDefault(pts[j])+n;
   }
   foreach(var f in p.faces){
    V a=pts[f[0]],b=pts[f[1]],c=pts[f[2]],n=unit(Cross(b-a,c-a));
    V N(V v){var w=unit(sums[v]);return Dot(w,n)>.62f?w:n;}
    Tri tri=new(){a=a,e=b-a,f=c-a,n=n,x=N(a),y=N(b),z=N(c),c=(a+b+c)/3,id=part};
    if(uv!=null){
     var t=uv[faceIndex++];
     tri.origin=new UV(t[0]);
     tri.u=new UV(t[1])-tri.origin;
     tri.v=new UV(t[2])-tri.origin;
    }
    list.Add(tri);
   }
  }
  tris=list.ToArray();build.Clear();Build(0,tris.Length);nodes=build.ToArray();
 }
 static int Build(int a,int b){
  int idx=build.Count;build.Add(default);
  V lo=new(1e8f),hi=-lo;
  for(int i=a;i<b;i++){
   ref Tri t=ref tris[i];lo=V.Min(lo,V.Min(t.a,V.Min(t.a+t.e,t.a+t.f)));hi=V.Max(hi,V.Max(t.a,V.Max(t.a+t.e,t.a+t.f)));
  }
  Box node=new(){lo=lo-new V(.001f),hi=hi+new V(.001f),start=a,end=b};
  if(b-a>6){int k=Axis(hi-lo);Array.Sort(tris,a,b-a,Comparer<Tri>.Create((p,q)=>p.c[k].CompareTo(q.c[k])));node.l=Build(a,(a+b)/2);node.r=Build((a+b)/2,b);}
  build[idx]=node;return idx;
 }
 static bool Trace(V pos,V d,ref Hit hit,bool shadow=false){
  Span<int> stack=stackalloc int[64];int count=1;stack[0]=0;V inv=One/d;
  while(count>0){
   ref Box b=ref nodes[stack[--count]];V l=(b.lo-pos)*inv,h=(b.hi-pos)*inv,m=V.Min(l,h),n=V.Max(l,h);
   if(MathF.Max(MathF.Max(m.X,m.Y),MathF.Max(.008f,m.Z))>MathF.Min(MathF.Min(n.X,n.Y),MathF.Min(hit.dist,n.Z)))continue;
   if(b.l!=0){stack[count++]=b.l;stack[count++]=b.r;continue;}
   for(int i=b.start;i<b.end;i++){
    ref Tri t=ref tris[i];var p=Cross(d,t.f);float det=Dot(t.e,p);
    if(MathF.Abs(det)<1e-9f)continue;
    V off=pos-t.a;float u=Dot(off,p)/det;
    if(u<0||u>1)continue;
    V q=Cross(off,t.e);float v=Dot(d,q)/det;
    if(v<0||u+v>1)continue;
    float dist=Dot(t.f,q)/det;
    if(dist<=.008f||dist>=hit.dist)continue;
    hit=new(){dist=dist,i=i,u=u,v=v};if(shadow)return true;
   }
  }
  return hit.i>=0;
 }
 static uint Hash(uint x){x^=x>>16;x*=0x7feb352d;x^=x>>15;x*=0x846ca68b;x^=x>>16;return x;}
 static float rnd(ref uint s){s+=0x9e3779b9;return (Hash(s)>>8)/16777216f;}
 static float mix(float a,float b,float t)=>a+(b-a)*t;
 static float smooth(float t){t=Clamp(t,0,1);return t*t*(3-2*t);}
 static float noise(float u,float v,int w,int h){
  u*=w;v*=h;int i=(int)MathF.Floor(u),j=(int)MathF.Floor(v);
  float at(int x,int y)=>Hash((uint)(((x%w+w)%w)+4099*((y%h+h)%h)))/4294967296f-.5f;
  float a=smooth(u-i),b=smooth(v-j);
  return mix(mix(at(i,j),at(i+1,j),a),mix(at(i,j+1),at(i+1,j+1),a),b);
 }
 const int S=1024;
 static V[][] tiles=new V[8][];
 // The braided cord tiles are the ones shipped with the extension, with mip levels so that
 // yarns far below a pixel average out instead of shimmering.
 static List<V[]>[] cords=new List<V[]>[4];
 const float CORD_TILE=8;
 static List<V[]> Cord(string path){
  var bytes=File.ReadAllBytes(path);
  int w=BinaryPrimitives.ReadInt32BigEndian(bytes.AsSpan(16)),h=BinaryPrimitives.ReadInt32BigEndian(bytes.AsSpan(20));
  if(w!=h||bytes[24]!=8||bytes[25]!=2||bytes[28]!=0)throw new Exception("Cord tile must be a square 8 bit RGB PNG: "+path);
  using var packed=new MemoryStream();
  for(int at=8;at<bytes.Length;){
   int n=BinaryPrimitives.ReadInt32BigEndian(bytes.AsSpan(at));
   if(System.Text.Encoding.ASCII.GetString(bytes,at+4,4)=="IDAT")packed.Write(bytes,at+8,n);
   at+=n+12;
  }
  packed.Position=0;var raw=new byte[h*(w*3+1)];
  using(var zip=new ZLibStream(packed,CompressionMode.Decompress))zip.ReadExactly(raw);
  var pixels=new byte[w*h*3];
  for(int y=0;y<h;y++){
   int filter=raw[y*(w*3+1)];
   for(int x=0;x<w*3;x++){
    int i=y*w*3+x,a=x<3?0:pixels[i-3],b=y==0?0:pixels[i-w*3],c=x<3||y==0?0:pixels[i-w*3-3];
    int p=a+b-c,pa=Abs(p-a),pb=Abs(p-b),pc=Abs(p-c);
    int guess=filter switch{0=>0,1=>a,2=>b,3=>(a+b)/2,4=>pa<=pb&&pa<=pc?a:pb<=pc?b:c,_=>throw new Exception("PNG filter")};
    pixels[i]=(byte)(raw[y*(w*3+1)+1+x]+guess);
   }
  }
  var level=new V[w*w];
  for(int i=0;i<level.Length;i++){var col=new V(pixels[3*i],pixels[3*i+1],pixels[3*i+2]);level[i]=col*col/(255*255);}
  List<V[]> levels=new(){level};
  for(int s=w/2;s>0;s/=2){
   var up=levels[^1];var next=new V[s*s];
   for(int y=0;y<s;y++)for(int x=0;x<s;x++)next[y*s+x]=(up[4*y*s+2*x]+up[4*y*s+2*x+1]+up[(4*y+2)*s+2*x]+up[(4*y+2)*s+2*x+1])/4;
   levels.Add(next);
  }
  return levels;
 }
 static V Mip(List<V[]> levels,float u,float v,float footprint,float tile=CORD_TILE){
  int top=levels.Count-1;
  float level=Clamp(MathF.Log2(MathF.Max(1,footprint/tile*MathF.Sqrt(levels[0].Length))),0,top);
  V At(int k){
   var data=levels[k];int s=(int)MathF.Sqrt(data.Length);
   float x=u*s-.5f,y=-v*s-.5f;int i=(int)MathF.Floor(x),j=(int)MathF.Floor(y);float a=x-i,b=y-j;
   V T(int p,int q)=>data[((q%s+s)%s)*s+(p%s+s)%s];
   return V.Lerp(V.Lerp(T(i,j),T(i+1,j),a),V.Lerp(T(i,j+1),T(i+1,j+1),a),b);
  }
  int low=(int)level;
  return V.Lerp(At(low),At(Min(low+1,top)),level-low);
 }
 static void Materials(){
  V[] colors={new(174,132,88),new(106,124,109),new(85,62,46),new(213,198,180),new(223,198,156),new(37,36,40)};
  string[] names={"oak","moss","walnut","linen","birch","charcoal"};
  for(int k=0;k<(poang?6:4);k++){
   var mat=tiles[k]=new V[S*S];var rgb=new byte[S*S*3];
   Parallel.For(0,S,j=>{
    for(int i=0;i<S;i++){
     float u=(float)i/S,v=(float)j/S;
     float r=noise(u,v,1024,1024),value;
     if(k%2==0){
      float t=v+.035f*noise(u,v,3,5)+.009f*noise(u,v,6,11)+.0018f*noise(u,v,14,26);
      float ring=MathF.Sin(2*MathF.PI*(t*46+noise(u,t,2,10)*3));
      value=1+.13f*noise(u,t,4,36)+.18f*noise(u,t,9,150)+.12f*noise(u,t,37,475)+.05f*r+.032f*ring-.06f*MathF.Pow(MathF.Max(0,ring),6);
      if(k==4)value=1+(value-1)*.55f;
     }else{
      float f=MathF.Sin(2*MathF.PI*(u*180+.17f*noise(u,v,50,55))),g=MathF.Cos(2*MathF.PI*(v*180+.17f*noise(u,v,51,51)));
      value=1+.21f*r+.12f*f*g+.06f*noise(u,v,12,550)+.06f*noise(u,v,550,12)+.08f*noise(u,v,350,350);
     }
     V col=colors[k]*value;int idx=j*S+i;
     mat[idx]=col*col/(255*255);
     for(int c=0;c<3;c++)rgb[idx*3+c]=(byte)Clamp(col[c],0,255);
    }
   });
   Png(names[k]+".png",S,S,rgb);
  }
 }
 static V Sample(V p,ref Tri tri,Hit h,float footprint){
  int k=bindings[tri.id];
  if(k==-2)return flat[tri.id];
  if(k==-3)return new V(.022f,.020f,.018f);
  if(k==-4)return new V(.35f,.34f,.325f);
  if(k==-5)return new V(.018f,.018f,.019f);
  if(k==-6)return new V(.0135f,.013f,.0125f);
  if(k==-1)return new V(.086f,.073f,.063f);
  UV point=tri.origin+h.u*tri.u+h.v*tri.v;
  if(!workshop&&(k==1||k==3||k==5)){
   int axis=Axis(tri.n),major=axis==0?1:0;
   point=new UV(p[major],p[3-major-axis])/226;
  }
  float u=point.X,v=point.Y;
  if(k==8)return Mip(cords[2],u,v,footprint,780);
  if(k==9)return Mip(cords[3],u,v,footprint,226);
  if(k>=6)return Mip(cords[k-6],u,v,footprint);
  int ix=(int)MathF.Floor(u*S)&1023,iy=(int)MathF.Floor(-v*S)&1023;
  return tiles[k][ix+iy*S];
 }
 static V Shade(V p,V n,V ray,V color,int id,ref uint seed,int samples){
  V tangent=unit(Cross(n,MathF.Abs(n.Z)<.95f?UnitZ:UnitY)),bit=Cross(n,tangent);
  V origin=p+n*.25f;
  float light=0,ao=0,shine=0;
  float t0=rnd(ref seed),t1=rnd(ref seed),t2=rnd(ref seed),t3=rnd(ref seed);
  for(int k=0;k<samples;k++){
   float q=(k+t0)/samples;
   V l=unit(new V(-1460,-1200+1950*q,860+1470*((t1+k*.618034f)%1))-origin);
   float nl=Dot(n,l);
   Hit h=new(){i=-1,dist=4000};
   if(nl>0&&!Trace(origin,l,ref h,true)){
     light+=nl;shine+=MathF.Pow(MathF.Max(0,Dot(n,unit(l-ray))),24);
   }
   float a=2*MathF.PI*((t2+k*.618034f)%1),r=(k+t3)/samples;
   var d=(tangent*MathF.Cos(a)+bit*MathF.Sin(a))*MathF.Sqrt(r)+n*MathF.Sqrt(1-r);
   h=new(){i=-1,dist=650};
   if(Trace(origin,d,ref h))ao+=1/(1+h.dist/215);
  }
  light/=samples;shine/=samples;ao/=samples;
  float sky=(.56f+.18f*n.Z+.13f*Dot(n,unit(new V(1,-1,.2f))))*MathF.Pow(MathF.Max(.05f,1-ao),1.85f);
  V env=new V(.98f,1,1.04f)*sky+new V(1.03f,1,.95f)*light*1.01f;
  float rim=MathF.Pow(1-MathF.Max(0,Dot(-ray,n)),4);
  if(poang&&id!=0&&bindings[id]==-4)return color*env*.63f+new V(.65f*shine+.28f*rim*sky);
  bool dark=poang&&id!=0&&(bindings[id]==5||bindings[id]==9||bindings[id]<0);
  return color*env+new V((dark?.004f:id>2?.085f:.02f)*shine+(id==0?0:dark?.012f:.065f)*rim*sky);
 }
 static void Render(string file,int stage,int w,int samples,float az,float el,float span,float offset,float distance=4800,float shiftX=0,float shiftY=0,V aim=default){
  V dir=new(MathF.Sin(az)*MathF.Cos(el),-MathF.Cos(az)*MathF.Cos(el),MathF.Sin(el)),right=new(MathF.Cos(az),MathF.Sin(az),0),up=Cross(dir,right);
  V eye=dir*distance+UnitZ*offset+aim;
  byte[] data=new byte[w*w*3],mask=new byte[w*w*3];
  var radiance=new V[w*w];var albedo=new V[w*w];var normals=new V[w*w];var ranges=new float[w*w];
  Parallel.For(0,w,y=>{
   for(int x=0;x<w;x++){
    int idx=(y*w+x)*3;uint seed=Hash((uint)idx);V sum=Zero;int coverage=0;
    int aa=samples>=4?4:1;V pigment=Zero;
    for(int s=0;s<aa;s++){
     float u=(x+(aa==1?.5f:(s%2+.5f)/2))/w-.5f,v=.5f-(y+(aa==1?.5f:(s/2+.5f)/2))/w;
     V d=unit(-dir*distance+span*((u-shiftX)*right+(v+shiftY)*up));
     Hit h=new(){i=-1,dist=8000};V result;
     if(Trace(eye,d,ref h)){
      ref Tri tri=ref tris[h.i];V p=eye+d*h.dist;
      V n=unit(tri.x*(1-h.u-h.v)+tri.y*h.u+tri.z*h.v);if(Dot(n,d)>0)n=-n;
      V c=Sample(p,ref tri,h,h.dist*span/distance/w);
      result=Shade(p,n,d,c,tri.id,ref seed,samples);coverage++;pigment+=c;
      normals[idx/3]=n;ranges[idx/3]=h.dist;
     }else{
      float sign=dir.Y>0?-1:1;
      float twall=d.Y*sign>0?(1070-eye.Y*sign)/(d.Y*sign):1e8f, tfloor=d.Z<0?-eye.Z/d.Z:1e8f;
      bool floor=tfloor<twall;V p=eye+d*(floor?tfloor:twall);
      V world=p;
      p.Y*=sign;
      float grit=(rnd(ref seed)-.5f)*.03f+.05f*noise(p.X/900,(p.Y+p.Z)/900,9,9);
      float band=smooth((p.X-.34f*p.Z+800)/1350);
      if(floor){
       float side=Clamp((p.Y-650)/420,0,1);
       float value=.82f-.19f*side-.14f*band+grit;
       result=Shade(world,UnitZ,d,new V(.66f,.597f,.51f)*value,0,ref seed,samples);
       result*=1-.14f*MathF.Exp((p.Y-1070)/30);
       normals[idx/3]=UnitZ;ranges[idx/3]=tfloor;
      }else{
       float value=.99f-.34f*band-.12f*MathF.Exp(-p.Z/155)+grit;
       if(p.Z<62)value*=p.Z>58?.62f:.89f;
       result=new V(.83f,.784f,.696f)*value;
       normals[idx/3]=-UnitY;ranges[idx/3]=twall;
      }
      pigment+=One;
     }
     sum+=result*(1-.15f*(u*u+v*v));
    }
    radiance[idx/3]=sum/pigment;albedo[idx/3]=pigment/aa;
    mask[idx]=mask[idx+1]=mask[idx+2]=(byte)(coverage*255/aa);
   }
  });
  // Denoise illumination only, across nearby points of the same surface.
  Parallel.For(0,w,y=>{
   for(int x=0;x<w;x++){
    int i=y*w+x;
    V total=radiance[i];float weight=1;
    if(mask[3*i]==255||normals[i]==UnitZ)
    for(int j=Max(0,y-3);j<=Min(w-1,y+3);j++)for(int k=Max(0,x-3);k<=Min(w-1,x+3);k++){
     int a=j*w+k;
     if(mask[3*i]!=mask[3*a]||MathF.Abs(ranges[i]-ranges[a])>18||Dot(normals[i],normals[a])<.965f||DistanceSquared(albedo[i],albedo[a])>.15f)continue;
     float t=1/(1+.23f*((k-x)*(k-x)+(j-y)*(j-y))+12*DistanceSquared(radiance[i],radiance[a]));
     total+=t*radiance[a];weight+=t;
    }
    for(int c=0;c<3;c++){
     float a=total[c]*albedo[i][c]/weight;
     a=a>.78f?.78f+.22f*(1-MathF.Exp(-4.545f*(a-.78f))):a;
     data[3*i+c]=(byte)Clamp(255*MathF.Sqrt(a)+.5f,0,255);
    }
   }
  });
  Png(file+".png",w,w,data);Png(file+"-mask.png",w,w,mask);Console.WriteLine(file);
 }
 static void Png(string path,int w,int h,byte[] bytes){
  using var f=File.Create(path);f.Write(new byte[]{137,80,78,71,13,10,26,10});
  void chunk(string type,byte[] block){
   byte[] b=new byte[4];BinaryPrimitives.WriteInt32BigEndian(b,block.Length);f.Write(b);
   uint crc=0xffffffff;
   foreach(var seg in new[]{System.Text.Encoding.ASCII.GetBytes(type),block}){
    f.Write(seg);foreach(byte z in seg){crc^=z;for(int i=0;i<8;i++)crc=(crc>>1)^((crc&1)*0xedb88320u);}
   }
   BinaryPrimitives.WriteUInt32BigEndian(b,~crc);f.Write(b);
  }
  var hdr=new byte[13];BinaryPrimitives.WriteInt32BigEndian(hdr,w);BinaryPrimitives.WriteInt32BigEndian(hdr.AsSpan(4),h);
  hdr[8]=8;hdr[9]=2;chunk("IHDR",hdr);
  using var ms=new MemoryStream();using(var zip=new ZLibStream(ms,CompressionLevel.Fastest,true)){
   for(int i=0;i<h;i++){zip.WriteByte(0);zip.Write(bytes,i*w*3,w*3);}
  }
  chunk("IDAT",ms.ToArray());chunk("IEND",Array.Empty<byte>());
 }
 static void Main(string[] args){
  workshop=args.Contains("--workshop");
  string casing=args.FirstOrDefault(x=>x.StartsWith("--case="));
  general=casing!=null;
  poang=workshop||general||args.Contains("--poang");
  string repo=Directory.GetCurrentDirectory();
  Directory.SetCurrentDirectory(general?casing.Substring(7):workshop?"outputs/product-4":poang?"outputs/product-3":"outputs/product-2");
  Materials();
  if(general){
   var found=args.FirstOrDefault(x=>x.StartsWith("--finishes="));
   string folder=found!=null?found.Substring(11):Path.Combine(repo,"extension/autosad_furniture_studio/ui/finishes");
   cords[0]=Cord(Path.Combine(folder,"cord_charcoal.png"));cords[1]=Cord(Path.Combine(folder,"cord_natural.png"));cords[2]=Cord(Path.Combine(folder,"blackash.png"));cords[3]=Cord(Path.Combine(folder,"darkgrey.png"));
  }
  int w=int.Parse(args[0]),samples=int.Parse(args[1]);
  foreach(string key in args.Skip(2).Where(x=>!x.StartsWith("--"))){
   if(general){
    // name[@view], for example final@back. A flat-coloured "original" keeps its part swatches.
    var bits=key.Split('@');string view=bits.Length>1?bits[1]:"angle";
    Load(bits[0]+".json");
    if(view.StartsWith("photo-")){
     // Same solved camera as photo_match.py, so the render lines up with the maker's picture.
     var root=JsonDocument.Parse(File.ReadAllText("cameras.json")).RootElement;
     var c=root.GetProperty("cameras").GetProperty(view.Substring(6)).EnumerateArray().Select(v=>v.GetSingle()).ToArray();
     float k=root.GetProperty("scale").GetSingle();
     Render(bits[0]+"-"+view,3,w,samples,c[0],c[1],c[2]*k*1500/c[3],400*k,c[2]*k,c[4]/1500-.5f,c[5]/1500-.5f);
     continue;
    }
    if(view.StartsWith("near:")){
     // near:azimuth:elevation:span:x:y:z, a close look at one spot (radians, millimetres).
     var n=view.Substring(5).Split(':').Select(x=>float.Parse(x,System.Globalization.CultureInfo.InvariantCulture)).ToArray();
     Render(bits[0]+"-near-"+(args.Skip(2).Where(x=>x.Contains("@near:")).ToList().IndexOf(key)+1),3,w,samples,n[0],n[1],n[2],0,2400,0,0,new V(n[3],n[4],n[5]));
     continue;
    }
    var (az,el,span,mid)=view switch{"front"=>(0f,.05f,1080f,425f),"side"=>(PI_2,.05f,1080f,425f),"back"=>(MathF.PI,.05f,1080f,425f),
      "rear"=>(MathF.PI-.6f,.2f,1130f,410f),"seat"=>(.45f,.62f,900f,480f),_=>(.55f,.17f,1130f,410f)};
    Render(bits[0]+(bits.Length>1?"-"+view:""),3,w,samples,az,el,span,mid);
    continue;
   }
   int stage=Array.IndexOf(new[]{"before","sized","wood","final"},key);
   Load((key.StartsWith("original")?"original":stage<0?"final":key)+".json");
   if(stage<0)stage=3;
   if(poang){
    if(key.EndsWith("back"))Render(key,stage,w,samples,MathF.PI-.48f,.18f,1300,470);
    else if(key=="front")Render(key,stage,w,samples,0,.035f,1240,495);
    else if(key=="side")Render(key,stage,w,samples,1.45f,.1f,1280,485);
    else Render(key,stage,w,samples,.48235f,.16879f,1280,470,5319);
    continue;
   }
   if(key=="reference"){
    var z=JsonDocument.Parse(File.ReadAllText("camera.json")).RootElement.GetProperty("camera").EnumerateArray().Select(v=>v.GetSingle()).ToArray();
    // Overscan by 50 px on each side. Count any geometry outside
    // the original frame in the union instead of clipping it.
    Render(key,stage,w,samples,z[0],z[1],750/(.864f*z[3]),375,750/z[2],.864f*z[4],.864f*z[5]);
   }
   else if(key=="front")Render(key,stage,w,samples,0,.035f,970,373);
   else if(key=="side")Render(key,stage,w,samples,1.50f,.07f,970,375);
   else Render(key,stage,w,samples,.525f,.171f,1080,340);
  }
 }
}
