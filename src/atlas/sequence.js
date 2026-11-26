// Inspect each layer at its native frame timing without simulating Unity's effect renderer.
function previewSequence(container, layers, files, objectUrl) {
  const canvas = document.createElement('canvas');
  const controls = document.createElement('div');
  controls.className = 'sequence-controls';
  const layerPicker = document.createElement('select');
  layerPicker.setAttribute('aria-label', '预览序列层');
  layers.forEach((_, index) => layerPicker.add(new Option('图层 ' + (index + 1), String(index))));
  const slider = document.createElement('input');
  slider.type = 'range';
  slider.min = '0';
  slider.setAttribute('aria-label', '预览帧');
  const count = document.createElement('output');
  const toggle = document.createElement('button');
  toggle.className = 'btn';
  toggle.textContent = '播放';
  controls.append(layerPicker, slider, count, toggle);
  container.append(canvas, controls);

  let image,
    timer,
    running = false;
  const layer = () => layers[Number(layerPicker.value)];
  function stop() {
    clearTimeout(timer);
    running = false;
    toggle.textContent = '播放';
  }
  function draw() {
    const index = Number(slider.value);
    const frame = layer().frames[index];
    count.textContent = index + 1 + ' / ' + layer().frames.length;
    if (!image?.naturalWidth) return;
    const [, , width, height] = frame.rect;
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d').drawImage(image, ...frame.rect, 0, 0, width, height);
  }
  function advance() {
    draw();
    const active = layer();
    const index = Number(slider.value);
    timer = setTimeout(() => {
      let next = index + 1;
      if (active.loopFrameRange && next === active.loopFrameRange[1]) next = active.loopFrameRange[0];
      if (next >= active.frames.length) {
        stop();
        return;
      }
      slider.value = String(next);
      advance();
    }, active.frames[index].durationMs);
  }
  function load() {
    stop();
    slider.max = String(layer().frames.length - 1);
    slider.value = '0';
    canvas.width = 1;
    image = new Image();
    image.onload = draw;
    image.src = objectUrl(files.get(layer().file));
    draw();
  }
  slider.oninput = () => {
    stop();
    draw();
  };
  layerPicker.onchange = load;
  toggle.onclick = () => {
    if (running) {
      stop();
      return;
    }
    if (slider.value === slider.max) slider.value = '0';
    running = true;
    toggle.textContent = '暂停';
    advance();
  };
  load();
  return stop;
}
