export function hex(rgb: number[]) {
  return '#' + rgb.map(c => Math.round(c).toString(16).padStart(2,'0')).join('').toUpperCase();
}
export function channels(value: string) {
  return value.slice(1).match(/../g)!.map(s => parseInt(s,16));
}
// WCAG relative luminance in linear sRGB.
export function contrast(a: string, b: string) {
  const luminance = (value: string) => {
    const [r,g,b] = channels(value).map(n => n / 255).map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    return 0.2126*r + 0.7152*g + 0.0722*b + 0.05;
  };
  const ratio = luminance(a) / luminance(b);
  return Math.max(ratio, 1 / ratio);
}
export function hsl(value: string) {
  const [r,g,b] = channels(value).map(n => n / 255);
  const high = Math.max(r,g,b), low = Math.min(r,g,b), range = high-low;
  const hue = !range ? 0 : high === r ? (g-b)/range : high === g ? (b-r)/range+2 : (r-g)/range+4;
  const lightness = (low+high)/2;
  const saturation = range ? range / (1-Math.abs(2*lightness-1)) : 0;
  return 'hsl(' + Math.round((hue*60+360)%360) + ' ' + +(saturation*100).toFixed(1) + '% ' + +(lightness*100).toFixed(1) + '%)';
}

// Sample a bounded number of pixels, grouping similar colors by their high bits.
export function palette(data: Uint8ClampedArray) {
  const bins = new Map<number, number[]>();
  for (let i=0, step=4*Math.max(1,Math.floor(data.length/160000)); i<data.length; i+=step) {
    if (data[i+3] < 255) continue;
    const key = (data[i]>>5)*64 + (data[i+1]>>5)*8 + (data[i+2]>>5);
    const bin = bins.get(key) ?? [0,0,0,0];
    for (let j=0; j<3; j++) bin[j] += data[i+j];
    bin[3]++;
    bins.set(key,bin);
  }
  return [...bins.values()].sort((a,b)=>b[3]-a[3]).slice(0,8).map(bin=>hex(bin.slice(0,3).map(v=>v/bin[3])));
}
