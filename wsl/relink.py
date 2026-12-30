#!/usr/bin/env python3
"""Lee un tar por stdin y lo escribe por stdout con los enlaces absolutos hechos relativos.

Así ningún enlace de los archivos de Immich apunta fuera de su propia carpeta.
"""
import posixpath
import sys
import tarfile

src = tarfile.open(fileobj=sys.stdin.buffer, mode="r|")
dst = tarfile.open(fileobj=sys.stdout.buffer, mode="w|", format=tarfile.PAX_FORMAT)
for member in src:
    if member.isdev():
        continue
    if member.issym():
        folder = posixpath.dirname("/" + posixpath.normpath(member.name).lstrip("/"))
        # normpath sobre una ruta absoluta nunca sube por encima de "/"
        target = posixpath.normpath(posixpath.join(folder, member.linkname))
        member.linkname = posixpath.relpath("/" + target.lstrip("/"), folder)
        member.pax_headers.pop("linkpath", None)
    dst.addfile(member, src.extractfile(member) if member.isreg() else None)
dst.close()
