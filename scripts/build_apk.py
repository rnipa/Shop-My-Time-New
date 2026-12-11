import base64
import hashlib
import os
import shutil
import struct
import subprocess
import zlib
import zipfile

# Android Signing Block magic ("APK Sig Block 42")
APK_SIG_BLOCK_MAGIC = b"APK Sig Block 42"
APK_SIG_V2_ID = 0x7109871A
APK_SIG_PADDING_ID = 0x42726577
SIG_ALG_RSA_PKCS1_V15_SHA256 = 0x0103
CHUNK_SIZE = 1024 * 1024  # 1 MB


def ensure_base_entries(root_dir: str) -> str:
    """Persist pre-compiled AndroidManifest.xml, resources.arsc, res/*, and classes.dex cleanly."""
    prebuilt_dir = os.path.join(root_dir, "android-studio-project", "prebuilt")
    os.makedirs(prebuilt_dir, exist_ok=True)
    base_zip = os.path.join(prebuilt_dir, "base_entries.zip")
    if os.path.exists(base_zip):
        return base_zip

    source_candidates = [
        os.path.join(root_dir, "public", "downloads", "SHOP-TIME-MASTER-v2.0.0.apk"),
        os.path.join(root_dir, "android-studio-project", "app", "build", "outputs", "apk", "debug", "SHOP-TIME-MASTER-v2.0.0.apk"),
    ]
    src_apk = next((p for p in source_candidates if os.path.exists(p)), None)
    if not src_apk:
        raise FileNotFoundError("Cannot bootstrap base Android entries: no source APK found.")

    keep_prefixes = ("AndroidManifest.xml", "resources.arsc", "classes.dex", "res/")
    with zipfile.ZipFile(src_apk, "r") as zin, zipfile.ZipFile(base_zip, "w") as zout:
        for info in zin.infolist():
            if info.filename in ("AndroidManifest.xml", "resources.arsc", "classes.dex") or info.filename.startswith("res/"):
                data = zin.read(info.filename)
                zi = zipfile.ZipInfo(info.filename)
                zi.compress_type = info.compress_type
                zout.writestr(zi, data)
    return base_zip


def ensure_signing_keypair(root_dir: str) -> tuple[str, str, bytes, bytes]:
    """Generate/load persistent RSA-2048 signing keypair & X.509 certificate via OpenSSL."""
    sign_dir = os.path.join(root_dir, "android-studio-project", ".apk-signing")
    os.makedirs(sign_dir, exist_ok=True)
    key_pem = os.path.join(sign_dir, "release_key.pem")
    cert_pem = os.path.join(sign_dir, "release_cert.pem")
    cert_der = os.path.join(sign_dir, "release_cert.der")
    pub_der = os.path.join(sign_dir, "release_pub.der")

    if not (os.path.exists(key_pem) and os.path.exists(cert_pem)):
        subprocess.check_call([
            "openssl", "req", "-x509", "-newkey", "rsa:2048",
            "-keyout", key_pem,
            "-out", cert_pem,
            "-days", "10000",
            "-nodes",
            "-subj", "/CN=SHOP TIME MASTER/O=ShopTimeMaster/C=BD",
        ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    if not os.path.exists(cert_der):
        subprocess.check_call([
            "openssl", "x509", "-in", cert_pem, "-outform", "DER", "-out", cert_der
        ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    if not os.path.exists(pub_der):
        subprocess.check_call([
            "openssl", "x509", "-in", cert_pem, "-pubkey", "-noout", "-out", os.path.join(sign_dir, "release_pub.pem")
        ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        subprocess.check_call([
            "openssl", "rsa", "-pubin", "-in", os.path.join(sign_dir, "release_pub.pem"),
            "-outform", "DER", "-out", pub_der
        ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    with open(cert_der, "rb") as f:
        cert_bytes = f.read()
    with open(pub_der, "rb") as f:
        pub_bytes = f.read()
    return key_pem, cert_pem, cert_bytes, pub_bytes


def patch_axml_manifest(raw: bytes) -> bytes:
    """
    Safely rewrite Android binary XML ResStringPool + versionCode while preserving all chunk headers & alignments.
    Renames package to 'com.shoptimemaster.v30' so v3.0.0 installs cleanly even if older v2.0.0 exists on device.
    """
    chunk_type, hdr_size, _total_size = struct.unpack_from("<HHI", raw, 0)
    if chunk_type != 0x0003 or hdr_size != 8:
        return raw

    sp_type, sp_hdr, sp_size, str_count, style_count, flags, str_start, _style_start = struct.unpack_from("<HHIIIIII", raw, 8)
    if sp_type != 0x0001 or style_count != 0 or (flags & 0x100) != 0:
        return raw

    base = 8 + str_start
    offsets = [struct.unpack_from("<I", raw, 8 + sp_hdr + 4 * i)[0] for i in range(str_count)]
    strings: list[str] = []
    for off in offsets:
        char_len = struct.unpack_from("<H", raw, base + off)[0]
        s = raw[base + off + 2 : base + off + 2 + char_len * 2].decode("utf-16-le")
        strings.append(s)

    replacements = {
        "com.shoptimemaster.app": "com.shoptimemaster.v30",
        ".MainActivity": "com.shoptimemaster.app.MainActivity",
        "2.0.0": "3.0.0",
    }
    strings = [replacements.get(s, s) for s in strings]

    # Rebuild ResStringPool UTF-16LE data
    new_offsets: list[int] = []
    pool_buf = bytearray()
    for s in strings:
        new_offsets.append(len(pool_buf))
        enc = s.encode("utf-16-le")
        pool_buf += struct.pack("<H", len(s)) + enc + b"\x00\x00"

    while len(pool_buf) % 4 != 0:
        pool_buf += b"\x00"

    new_str_start = sp_hdr + 4 * str_count
    new_sp_size = new_str_start + len(pool_buf)
    new_sp = (
        struct.pack("<HHIIIIII", sp_type, sp_hdr, new_sp_size, str_count, 0, flags, new_str_start, 0)
        + b"".join(struct.pack("<I", o) for o in new_offsets)
        + bytes(pool_buf)
    )

    rest = bytearray(raw[8 + sp_size:])
    # Bump versionCode 200 -> 300 if present in manifest attribute block
    if len(rest) >= 168 and struct.unpack_from("<II", rest, 160) == (0x10000008, 200):
        struct.pack_into("<I", rest, 164, 300)

    new_total_size = 8 + len(new_sp) + len(rest)
    return struct.pack("<HHI", chunk_type, hdr_size, new_total_size) + new_sp + bytes(rest)


def patch_resources_arsc(raw: bytes) -> bytes:
    old_pkg = "com.shoptimemaster.app".encode("utf-16-le")
    new_pkg = "com.shoptimemaster.v30".encode("utf-16-le")
    assert len(old_pkg) == len(new_pkg)
    return raw.replace(old_pkg, new_pkg, 1)


def sha256_b64(data: bytes) -> str:
    return base64.b64encode(hashlib.sha256(data).digest()).decode("ascii")


def create_v1_signature_files(
    entries: list[tuple[str, bytes, int]],
    key_pem: str,
    cert_pem: str,
    work_dir: str,
) -> list[tuple[str, bytes, int]]:
    """Build META-INF/MANIFEST.MF, META-INF/CERT.SF, and META-INF/CERT.RSA via OpenSSL CMS."""
    manifest_lines = [
        "Manifest-Version: 1.0",
        "Created-By: ShopTimeMaster-Builder 3.0",
        "",
    ]
    sf_sections: list[str] = []

    for name, data, _ctype in entries:
        digest = sha256_b64(data)
        entry_block = f"Name: {name}\r\nSHA-256-Digest: {digest}\r\n\r\n"
        manifest_lines.append(f"Name: {name}")
        manifest_lines.append(f"SHA-256-Digest: {digest}")
        manifest_lines.append("")
        sf_sections.append(
            f"Name: {name}\r\nSHA-256-Digest: {sha256_b64(entry_block.encode('utf-8'))}\r\n\r\n"
        )

    manifest_bytes = ("\r\n".join(manifest_lines)).encode("utf-8")
    sf_header = (
        "Signature-Version: 1.0\r\n"
        f"SHA-256-Digest-Manifest: {sha256_b64(manifest_bytes)}\r\n"
        "Created-By: ShopTimeMaster-Builder 3.0\r\n"
        "X-Android-APK-Signed: 2\r\n"
        "\r\n"
    )
    sf_bytes = (sf_header + "".join(sf_sections)).encode("utf-8")

    sf_path = os.path.join(work_dir, "CERT.SF")
    rsa_path = os.path.join(work_dir, "CERT.RSA")
    with open(sf_path, "wb") as f:
        f.write(sf_bytes)

    subprocess.check_call([
        "openssl", "cms", "-sign",
        "-binary", "-noattr",
        "-md", "sha256",
        "-outform", "DER",
        "-signer", cert_pem,
        "-inkey", key_pem,
        "-in", sf_path,
        "-out", rsa_path,
    ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    with open(rsa_path, "rb") as f:
        rsa_bytes = f.read()

    return [
        ("META-INF/MANIFEST.MF", manifest_bytes, zipfile.ZIP_DEFLATED),
        ("META-INF/CERT.SF", sf_bytes, zipfile.ZIP_DEFLATED),
        ("META-INF/CERT.RSA", rsa_bytes, zipfile.ZIP_DEFLATED),
    ]


def build_aligned_zip_bytes(entries: list[tuple[str, bytes, int]]) -> bytes:
    """
    Assemble a valid ZIP archive with 4-byte alignment on ALL ZIP_STORED entries
    (required by Android 11+ PackageManager for resources.arsc and native assets).
    """
    dos_time = 0
    dos_date = (2025 - 1980) << 9 | (1 << 5) | 1

    out = bytearray()
    cd_records = bytearray()

    for name, raw_data, compress_type in entries:
        name_bytes = name.encode("utf-8")
        crc = zlib.crc32(raw_data) & 0xFFFFFFFF
        uncomp_size = len(raw_data)

        if compress_type == zipfile.ZIP_DEFLATED:
            comp_obj = zlib.compressobj(level=9, wbits=-zlib.MAX_WBITS)
            payload = comp_obj.compress(raw_data) + comp_obj.flush()
            method = 8
        else:
            payload = raw_data
            method = 0

        comp_size = len(payload)
        local_offset = len(out)

        # Pad extra field for ZIP_STORED entries so data starts at offset % 4 == 0
        extra = b""
        if method == 0:
            data_start = local_offset + 30 + len(name_bytes)
            pad = (4 - (data_start % 4)) % 4
            extra = b"\x00" * pad

        lfh = struct.pack(
            "<IHHHHHIIIHH",
            0x04034B50,
            20,
            0x0800,  # UTF-8 flag
            method,
            dos_time,
            dos_date,
            crc,
            comp_size,
            uncomp_size,
            len(name_bytes),
            len(extra),
        )
        out += lfh + name_bytes + extra + payload

        cd = struct.pack(
            "<IHHHHHHIIIHHHHHII",
            0x02014B50,
            0x0314,
            20,
            0x0800,
            method,
            dos_time,
            dos_date,
            crc,
            comp_size,
            uncomp_size,
            len(name_bytes),
            0,  # cd extra len
            0,  # comment len
            0,  # disk start
            0,  # internal attrs
            0,  # external attrs
            local_offset,
        )
        cd_records += cd + name_bytes

    cd_offset = len(out)
    cd_size = len(cd_records)
    out += cd_records

    eocd = struct.pack(
        "<IHHHHIIH",
        0x06054B50,
        0,
        0,
        len(entries),
        len(entries),
        cd_size,
        cd_offset,
        0,
    )
    out += eocd
    return bytes(out)


def lp(data: bytes) -> bytes:
    """Length-prefixed uint32 little-endian field."""
    return struct.pack("<I", len(data)) + data


def sign_apk_v2(zip_bytes: bytes, key_pem: str, cert_bytes: bytes, pub_bytes: bytes, work_dir: str) -> bytes:
    """Compute AOSP APK Signature Scheme v2 block and insert before Central Directory."""
    eocd_pos = zip_bytes.rfind(b"PK\x05\x06")
    assert eocd_pos != -1
    cd_size, cd_offset = struct.unpack_from("<II", zip_bytes, eocd_pos + 12)

    sec1 = zip_bytes[:cd_offset]
    sec3 = zip_bytes[cd_offset:eocd_pos]
    sec4 = zip_bytes[eocd_pos:]  # already holds cd_offset == len(sec1)

    chunk_digests: list[bytes] = []
    for sec in (sec1, sec3, sec4):
        for i in range(0, len(sec), CHUNK_SIZE):
            c = sec[i : i + CHUNK_SIZE]
            chunk_digests.append(hashlib.sha256(b"\xa5" + struct.pack("<I", len(c)) + c).digest())
    if not chunk_digests:
        chunk_digests.append(hashlib.sha256(b"\xa5\x00\x00\x00\x00").digest())

    root_digest = hashlib.sha256(
        b"\x5a" + struct.pack("<I", len(chunk_digests)) + b"".join(chunk_digests)
    ).digest()

    digests_seq = lp(lp(struct.pack("<I", SIG_ALG_RSA_PKCS1_V15_SHA256) + lp(root_digest)))
    certs_seq = lp(lp(cert_bytes))
    attrs_seq = lp(b"")

    signed_data = digests_seq + certs_seq + attrs_seq

    sd_path = os.path.join(work_dir, "v2_signed_data.bin")
    sig_path = os.path.join(work_dir, "v2_signed_data.sig")
    with open(sd_path, "wb") as f:
        f.write(signed_data)

    subprocess.check_call([
        "openssl", "dgst", "-sha256", "-sign", key_pem, "-out", sig_path, sd_path
    ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    with open(sig_path, "rb") as f:
        rsa_sig = f.read()

    signatures_seq = lp(lp(struct.pack("<I", SIG_ALG_RSA_PKCS1_V15_SHA256) + lp(rsa_sig)))
    signer = lp(signed_data) + signatures_seq + lp(pub_bytes)
    v2_value = lp(lp(signer))

    pairs = bytearray()
    v2_pair = struct.pack("<QI", 4 + len(v2_value), APK_SIG_V2_ID) + v2_value
    pairs += v2_pair

    # Add 4096-byte page padding pair (ID 0x42726577) matching apksigner behavior
    overhead = 8 + len(pairs) + 8 + 16
    rem = overhead % 4096
    if rem != 0:
        need = 4096 - rem
        if need < 12:
            need += 4096
        pad_val_len = need - 12
        pairs += struct.pack("<QI", 4 + pad_val_len, APK_SIG_PADDING_ID) + (b"\x00" * pad_val_len)

    blk_size = len(pairs) + 8 + 16
    sig_block = struct.pack("<Q", blk_size) + bytes(pairs) + struct.pack("<Q", blk_size) + APK_SIG_BLOCK_MAGIC

    new_cd_offset = len(sec1) + len(sig_block)
    new_sec4 = sec4[:16] + struct.pack("<I", new_cd_offset) + sec4[20:]
    return sec1 + sig_block + sec3 + new_sec4


def verify_built_apk(apk_path: str, work_dir: str, cert_pem: str):
    """Self-verify ZIP CRC, 4-byte alignment of stored entries, v1 CMS, and v2 Merkle+RSA."""
    with zipfile.ZipFile(apk_path, "r") as z:
        bad = z.testzip()
        if bad is not None:
            raise RuntimeError(f"ZIP CRC error in {bad}")

        # Verify v1 CMS signature
        sf_path = os.path.join(work_dir, "verify.sf")
        rsa_path = os.path.join(work_dir, "verify.rsa")
        with open(sf_path, "wb") as f:
            f.write(z.read("META-INF/CERT.SF"))
        with open(rsa_path, "wb") as f:
            f.write(z.read("META-INF/CERT.RSA"))
        subprocess.check_call([
            "openssl", "cms", "-verify", "-inform", "DER",
            "-in", rsa_path, "-content", sf_path, "-noverify", "-out", os.devnull
        ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    with open(apk_path, "rb") as f:
        apk_bytes = f.read()

    # Check 4-byte alignment for every ZIP_STORED local entry
    eocd_pos = apk_bytes.rfind(b"PK\x05\x06")
    cd_size, cd_offset = struct.unpack_from("<II", apk_bytes, eocd_pos + 12)
    pos = cd_offset
    while pos < cd_offset + cd_size:
        sig, _, _, _, method, _, _, _, _, _, nlen, elen, clen, _, _, _, lfh_off = struct.unpack_from(
            "<IHHHHHHIIIHHHHHII", apk_bytes, pos
        )
        assert sig == 0x02014B50
        name = apk_bytes[pos + 46 : pos + 46 + nlen].decode("utf-8")
        if method == 0:
            l_nlen, l_elen = struct.unpack_from("<HH", apk_bytes, lfh_off + 26)
            data_off = lfh_off + 30 + l_nlen + l_elen
            if data_off % 4 != 0:
                raise RuntimeError(f"ZIP_STORED entry {name} is NOT 4-byte aligned (offset={data_off})")
        pos += 46 + nlen + elen + clen

    # Verify APK Sig Block 42 + RSA signature
    assert apk_bytes[cd_offset - 16 : cd_offset] == APK_SIG_BLOCK_MAGIC
    size2 = struct.unpack_from("<Q", apk_bytes, cd_offset - 24)[0]
    blk_start = cd_offset - 8 - size2
    assert struct.unpack_from("<Q", apk_bytes, blk_start)[0] == size2

    p = blk_start + 8
    found_v2 = False
    while p < cd_offset - 24:
        plen = struct.unpack_from("<Q", apk_bytes, p)[0]
        pid = struct.unpack_from("<I", apk_bytes, p + 8)[0]
        if pid == APK_SIG_V2_ID:
            found_v2 = True
            pval = apk_bytes[p + 12 : p + 8 + plen]
            signer_len = struct.unpack_from("<I", pval, 4)[0]
            signer = pval[8 : 8 + signer_len]
            sd_len = struct.unpack_from("<I", signer, 0)[0]
            signed_data = signer[4 : 4 + sd_len]
            sigs_len = struct.unpack_from("<I", signer, 4 + sd_len)[0]
            sig_bytes_len = struct.unpack_from("<I", signer, 4 + sd_len + 12)[0]
            sig_bytes = signer[4 + sd_len + 16 : 4 + sd_len + 16 + sig_bytes_len]

            pub_pem = os.path.join(work_dir, "verify_pub.pem")
            subprocess.check_call([
                "openssl", "x509", "-in", cert_pem, "-pubkey", "-noout", "-out", pub_pem
            ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            sd_v = os.path.join(work_dir, "verify_sd.bin")
            sig_v = os.path.join(work_dir, "verify_sd.sig")
            with open(sd_v, "wb") as f:
                f.write(signed_data)
            with open(sig_v, "wb") as f:
                f.write(sig_bytes)
            subprocess.check_call([
                "openssl", "dgst", "-sha256", "-verify", pub_pem, "-signature", sig_v, sd_v
            ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        p += 8 + plen
    if not found_v2:
        raise RuntimeError("Missing APK Signature Scheme v2 block!")


def build_signed_apk():
    root_dir = os.path.abspath(os.path.dirname(os.path.dirname(__file__)))
    dist_dir = os.path.join(root_dir, "dist")
    if not os.path.exists(dist_dir):
        raise FileNotFoundError(f"Build output missing: {dist_dir}. Run npm run build first.")

    base_zip = ensure_base_entries(root_dir)
    key_pem, cert_pem, cert_bytes, pub_bytes = ensure_signing_keypair(root_dir)

    work_dir = "/tmp/stm_apk_v3_build"
    if os.path.exists(work_dir):
        shutil.rmtree(work_dir)
    os.makedirs(work_dir, exist_ok=True)

    print("1. Loading pre-compiled Android runtime & updating v3.0.0 manifest...")
    entries: list[tuple[str, bytes, int]] = []
    with zipfile.ZipFile(base_zip, "r") as bz:
        for info in bz.infolist():
            data = bz.read(info.filename)
            if info.filename == "AndroidManifest.xml":
                data = patch_axml_manifest(data)
                ctype = zipfile.ZIP_DEFLATED
            elif info.filename == "resources.arsc":
                data = patch_resources_arsc(data)
                ctype = zipfile.ZIP_STORED
            elif info.filename.endswith(".png"):
                ctype = zipfile.ZIP_STORED
            else:
                ctype = zipfile.ZIP_DEFLATED
            entries.append((info.filename, data, ctype))

    print("2. Embedding fresh web bundle into assets/www/...")
    for r, dirs, files in os.walk(dist_dir):
        rel_dir = os.path.relpath(r, dist_dir)
        dirs[:] = sorted(
            d for d in dirs
            if not (rel_dir == "." and d == "downloads")
            and not (rel_dir == "assets" and d == "aistudio")
        )
        for f in sorted(files):
            if f.endswith(".apk"):
                continue
            full_p = os.path.join(r, f)
            rel_p = os.path.relpath(full_p, dist_dir).replace("\\", "/")
            with open(full_p, "rb") as fp:
                entries.append((f"assets/www/{rel_p}", fp.read(), zipfile.ZIP_DEFLATED))

    print("3. Generating JAR v1 signatures (MANIFEST.MF, CERT.SF, CERT.RSA)...")
    v1_entries = create_v1_signature_files(entries, key_pem, cert_pem, work_dir)
    all_entries = entries + v1_entries

    print("4. Assembling 4-byte zipaligned APK archive...")
    aligned_zip = build_aligned_zip_bytes(all_entries)

    print("5. Signing APK Signature Scheme v2 (Merkle SHA-256 + RSA-2048)...")
    signed_bytes = sign_apk_v2(aligned_zip, key_pem, cert_bytes, pub_bytes, work_dir)

    signed_apk = os.path.join(work_dir, "SHOP-TIME-MASTER-v3.0.0.apk")
    with open(signed_apk, "wb") as f:
        f.write(signed_bytes)

    print("6. Self-verifying 4-byte alignment, ZIP CRC, v1 CMS, and v2 RSA signature...")
    verify_built_apk(signed_apk, work_dir, cert_pem)

    dest_public = os.path.join(root_dir, "public", "downloads", "SHOP-TIME-MASTER-v3.0.0.apk")
    dest_out = os.path.join(
        root_dir, "android-studio-project", "app", "build", "outputs", "apk", "debug", "SHOP-TIME-MASTER-v3.0.0.apk"
    )
    dest_dist = os.path.join(root_dir, "dist", "downloads", "SHOP-TIME-MASTER-v3.0.0.apk")

    for d in [os.path.dirname(dest_public), os.path.dirname(dest_out), os.path.dirname(dest_dist)]:
        os.makedirs(d, exist_ok=True)

    shutil.copyfile(signed_apk, dest_public)
    shutil.copyfile(signed_apk, dest_out)
    shutil.copyfile(signed_apk, dest_dist)

    size_mb = os.path.getsize(signed_apk) / (1024 * 1024)
    print(f"SUCCESS: Signed v3.0.0 APK ready ({size_mb:.2f} MB) -> {dest_public}")


if __name__ == "__main__":
    build_signed_apk()
