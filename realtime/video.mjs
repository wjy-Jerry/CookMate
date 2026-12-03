export async function imageSource(path) {
  const image = new Image();
  image.src = path;
  await image.decode();
  return image;
}

export function canvasVideo(canvas, fps = 12) {
  const stream = canvas.captureStream(fps);
  return { stream, close: () => stream.getTracks().forEach(track => track.stop()) };
}

export async function sampleVideo() {
  const pictures = await Promise.all(['chicken', 'pasta', 'garlic'].map(name => imageSource('/assets/' + name + '.webp')));
  const canvas = Object.assign(document.createElement('canvas'), { width: 480, height: 300 });
  const context = canvas.getContext('2d');
  let index = 0;
  const draw = () => {
    const photo = pictures[Math.floor(index / 120) % pictures.length];
    context.fillStyle = '#26382e';
    context.fillRect(0, 0, canvas.width, canvas.height);
    const scale = Math.min(canvas.width / photo.width, canvas.height / photo.height);
    const width = photo.width * scale;
    const height = photo.height * scale;
    context.drawImage(photo, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
    index++;
  };
  draw();
  const video = canvasVideo(canvas);
  const timer = setInterval(draw, 1000 / 12);
  return { stream: video.stream, close: () => { clearInterval(timer); video.close(); } };
}
