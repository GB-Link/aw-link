const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) c = c & 1 ? (c >>> 1) ^ 0xEDB88320 : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

/** The CRC-32 a ROM is recognized by, 8 lowercase hex digits. */
export function crc32(data: Uint8Array): string {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xFF] ^ (c >>> 8);
  return ((c ^ 0xFFFFFFFF) >>> 0).toString(16).padStart(8, '0');
}

/** The game code in a GBA cartridge header, or '' when the file is too short to have one. */
export function headerCode(rom: Uint8Array): string {
  if (rom.length < 0xC0) return '';
  return String.fromCharCode(rom[0xAC], rom[0xAD], rom[0xAE], rom[0xAF]);
}
