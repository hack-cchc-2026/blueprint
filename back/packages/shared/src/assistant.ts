// Secrets have a separate, private confirmation field. Never put them in the language model context.
export const assistantCredential = /\b(contrase[ñn]a|password|clave\s*[:=]|(?:con |mi )clave\b|(?:clave|llave) (?:privada|de acceso|de prueba|de ensayo|de voz)|trial[ _-]?key|bearer\s+\S+|sk-[\w-]{15,})|\b(?:usuario|cuenta)\b.*\bclave\s+\S+/iu;
