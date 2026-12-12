// Argument construction only. Not connected to the web server and NOT a full
// container lifecycle manager. Docker daemon access is highly privileged.
const IMAGE = /^[a-z0-9]+(?:[._/-][a-z0-9]+)*(?::[a-z0-9._-]+)?@sha256:[a-f0-9]{64}$/;
export function denyAllDockerArgs(image) {
  if (typeof image !== 'string' || !IMAGE.test(image)) throw new Error('A verified digest-pinned worker image is required');
  return ['run','--rm','--interactive','--network=none','--read-only','--cap-drop=ALL','--security-opt=no-new-privileges','--pids-limit=64','--memory=256m','--cpus=1','--user=65532:65532','--tmpfs=/tmp:rw,noexec,nosuid,nodev,size=16m','--pull=never',image];
}
