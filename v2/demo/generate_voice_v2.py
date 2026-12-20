#!/usr/bin/env python3
"""
Genera la narración por escenas en español latinoamericano usando ElevenLabs.
Lee la clave EXCLUSIVAMENTE desde la variable de entorno ELEVENLABS_API_KEY.
"""
import json
import os
import subprocess
import sys
import urllib.request
from pathlib import Path

API_KEY = os.environ.get("ELEVENLABS_API_KEY", "").strip()
if not API_KEY:
    print("ERROR: Falta la variable de entorno ELEVENLABS_API_KEY.", file=sys.stderr)
    sys.exit(1)

# Voz natural chilena / latinoamericana (Ignacio)
VOICE_ID = os.environ.get("ELEVENLABS_VOICE_ID", "NDx3GTwfaeouBvRv4NrB")
MODEL_ID = os.environ.get("ELEVENLABS_MODEL_ID", "eleven_multilingual_v2")

OUT_DIR = Path(__file__).parent / "audio_v2"
OUT_DIR.mkdir(parents=True, exist_ok=True)

SCENES = [
    (
        "01_problema",
        "Construir una casa parece simple en el papel, pero en obra la realidad es otra. "
        "La planificación maestra vive en un Excel, el stock de materiales en un ERP, las compras en correos "
        "y la coordinación con bodega, proveedores y maestros se pierde en decenas de chats y llamadas sueltas. "
        "¿El resultado? El jefe de terreno planifica su semana convencido de que el lunes podrá instalar la cerámica, "
        "pero recién el lunes a las ocho de la mañana descubre que faltó fragüe, no había focos de iluminación o el despacho se atrasó. "
        "Ese pequeño bloqueo detiene a la cuadrilla completa, genera sobrecostos y corre toda la fecha de entrega de la casa.",
    ),
    (
        "02_solucion",
        "Para resolver este problema nace Dextraba: una plataforma agéntica que centraliza la planificación de tu obra "
        "y se encarga de liberar las restricciones antes de que se conviertan en atrasos. "
        "Dextraba conecta tu Carta Gantt maestra, tu planificación semanal, el inventario en vivo del ERP "
        "y a todo tu equipo en un solo lugar, con agentes autónomos capaces de verificar stock, "
        "escribir por WhatsApp y llamar por teléfono para destrabar cada partida antes del lunes.",
    ),
    (
        "03_obra_equipo",
        "Veamos cómo funciona en una obra real: la construcción de Casa Los Robles, una vivienda unifamiliar de ciento ochenta y cinco metros cuadrados. "
        "Aquí centralizamos la ficha del proyecto, la conexión en vivo al ERP —donde vemos el stock exacto de bodega y las órdenes de compra abiertas— "
        "y la Carta Gantt maestra. Además, en la sección de Equipo organizamos a todos los contactos por grupos operativos: "
        "Jefatura con Martín Soto, Bodega con Rodrigo Fuentes, Proveedores con Camila Vega y la cuadrilla de terreno con Diego Morales. "
        "Todo el proyecto comparte una única fuente de verdad.",
    ),
    (
        "04_planificaciones",
        "Casa Los Robles opera con exactamente dos planificaciones conectadas entre sí. "
        "La primera es la Carta Gantt Maestra, que define la ruta completa de inicio a fin: "
        "desde excavaciones y obra gruesa ya completadas, hasta terminaciones y entrega final. "
        "La segunda es la Planificación Semanal a tres semanas para el frente de terminaciones: "
        "en Semana Uno tenemos la Instalación de Cerámica en baño principal y cocina; "
        "en Semana Dos, puertas y ventanas termopanel; y en Semana Tres, artefactos sanitarios y grifería. "
        "Cada tarea semanal se valida automáticamente contra su código y fechas en la Gantt maestra.",
    ),
    (
        "05_catalogo_seguimiento",
        "¿Cómo sabe Dextraba qué revisar en cada partida? Gracias al Catálogo de Partidas. "
        "Para Instalación de Cerámica, el catálogo define los requisitos clave —cerámica, fragüe, niveladores, esmeril, cuadrilla e iluminación— "
        "y un flujo condicional paso a paso: primero consulta el ERP; si no hay dato, escribe a bodega; si falta stock, llama al proveedor; "
        "y si alguien no responde, escala a jefatura. Al abrir el plan de la partida en el editor de automatizaciones, "
        "vemos el mismo flujo homologado listo para ejecutarse sobre dos trabas reales detectadas hoy: "
        "falta confirmar los focos de iluminación en bodega y el despacho de fragüe y niveladores.",
    ),
    (
        "06_whatsapp",
        "Ejecutamos la primera gestión: el agente envía un mensaje de WhatsApp a Rodrigo Fuentes en bodega "
        "para confirmar los focos LED y la extensión eléctrica, ya que ese dato no existe en el ERP. "
        "Observa cómo la conversación ocurre en tiempo real: Rodrigo recibe el contexto exacto de Casa Los Robles "
        "y responde confirmando que los equipos ya están separados para el lunes. "
        "Al instante, Dextraba interpreta la respuesta con inteligencia artificial y libera automáticamente la restricción en el checklist.",
    ),
    (
        "07_llamada",
        "Para el fragüe y los niveladores faltantes en la ruta crítica, la situación requiere confirmación inmediata. "
        "El agente inicia una llamada telefónica directa a Camila Vega, nuestra proveedora de insumos. "
        "Durante la llamada, el agente detalla la partida, las cantidades faltantes y la fecha límite, "
        "y Camila confirma que el despacho llega mañana temprano a la obra. "
        "Al colgar, la llamada queda registrada con su transcripción y la traba de materiales queda completamente destrabada.",
    ),
    (
        "08_resultado_cierre",
        "Al volver al tablero principal de Casa Los Robles vemos el impacto directo: "
        "la partida crítica de Instalación de Cerámica pasó de bloqueada a cinco de cinco restricciones liberadas antes del viernes, "
        "con trazabilidad completa de cada validación en ERP, cada mensaje y cada llamada. "
        "Sin perseguir personas por chats sueltos y sin sorpresas el lunes en terreno. "
        "Con Dextraba, tu equipo planifica con certeza, protege la ruta crítica y entrega cada obra a tiempo.",
    ),
]


def probe_duration(mp3_path: Path) -> float:
    out = subprocess.check_output(
        [
            "ffprobe",
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
            str(mp3_path),
        ],
        text=True,
    ).strip()
    return float(out)


def generate_scene(scene_id: str, text: str) -> float:
    out_file = OUT_DIR / f"{scene_id}.mp3"
    url = f"https://api.elevenlabs.io/v1/text-to-speech/{VOICE_ID}"
    payload = json.dumps(
        {
            "text": text,
            "model_id": MODEL_ID,
            "voice_settings": {
                "stability": 0.45,
                "similarity_boost": 0.80,
                "style": 0.35,
                "use_speaker_boost": True,
            },
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=payload,
        headers={
            "xi-api-key": API_KEY,
            "Content-Type": "application/json",
            "Accept": "audio/mpeg",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=60) as resp:
        out_file.write_bytes(resp.read())
    dur = probe_duration(out_file)
    print(f"OK {scene_id}.mp3 -> {dur:.2f}s")
    return dur


def main():
    manifest = {}
    total = 0.0
    for scene_id, text in SCENES:
        dur = generate_scene(scene_id, text)
        manifest[scene_id] = {"file": f"{scene_id}.mp3", "duration": round(dur, 3)}
        total += dur
    manifest["_total_seconds"] = round(total, 3)
    (OUT_DIR / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(f"TOTAL VOICEOVER: {total:.2f}s ({total/60:.2f} min)")


if __name__ == "__main__":
    main()
