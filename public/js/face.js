// Face recognition in the browser (face-api, MIT licence). Everything runs on this device: the photo and the
// camera picture never leave it. Only a "face fingerprint" (128 numbers) is sent to our own server, which
// compares it with the one registered for that person.

const MODEL_URL = '/vendor/face-api/model';
let api = null;
let loading = null;

/** Load the engine and the three small models it needs (detector, face points, recognition). */
export function loadFaceEngine() {
  if (api) return Promise.resolve(api);
  loading ??= (async () => {
    const faceapi = await import('/vendor/face-api/face-api.esm.js');
    await faceapi.tf.ready();
    await Promise.all([
      faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_URL),
      faceapi.nets.faceLandmark68Net.loadFromUri(MODEL_URL),
      faceapi.nets.faceRecognitionNet.loadFromUri(MODEL_URL),
    ]);
    api = faceapi;
    return api;
  })();
  return loading;
}

/**
 * Find the faces in a picture (img, video or canvas).
 * Returns { count, descriptor } – descriptor is the largest face's fingerprint (plain array), or null.
 */
export async function describeFaces(source) {
  const faceapi = await loadFaceEngine();
  const options = new faceapi.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.45 });
  const found = await faceapi.detectAllFaces(source, options).withFaceLandmarks().withFaceDescriptors();
  if (!found.length) return { count: 0, descriptor: null };
  const biggest = found.reduce((a, b) => (b.detection.box.area > a.detection.box.area ? b : a));
  return { count: found.length, descriptor: Array.from(biggest.descriptor) };
}

/** Open the front camera into a <video> element. */
export async function startCamera(video) {
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false });
  video.srcObject = stream;
  video.muted = true;
  video.playsInline = true;
  await video.play();
  return stream;
}

export function stopCamera(stream) {
  stream?.getTracks().forEach((t) => t.stop());
}

/** A face fingerprint from an image file (registration photo). The photo itself is not kept. */
export async function describeFile(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return await describeFaces(img);
  } finally {
    URL.revokeObjectURL(url);
  }
}
