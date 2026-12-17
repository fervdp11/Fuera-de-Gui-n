export const games = {
  media: { name: 'La media humana', icon: '🎯', color: '#b7f759', min: 3, tag: 'INTUICIÓN', description: 'Mueve la barra y acércate a lo que piensa el grupo.', rules: 'Todos proponen preguntas a la vez. Ante la pregunta elegida, todos responden del 0 al 100 en secreto. Cuanto más cerca estés de la media, más puntos ganas.' },
  infiltrado: { name: 'El infiltrado del porcentaje', icon: '🕵️', color: '#e999fd', min: 4, tag: 'DEDUCCIÓN', description: 'Alguien está respondiendo sin saber la pregunta entera.', rules: 'El infiltrado solo ve algunas letras. Todos dan su porcentaje, lo defienden en el chat y votan. El infiltrado gana puntos por cada ronda que sobrevive.' },
  impostor: { name: 'El impostor clásico', icon: '👀', color: '#ff9468', min: 3, tag: 'ENGAÑO', description: 'Da una pista sin delatar la palabra… ni delatarte.', rules: 'Cada persona escribe una pista sobre la palabra secreta. Los impostores fingen conocerla. Debatid y votad hasta descubrir a todos los impostores o hasta que estos alcancen la paridad.' },
  dibujo: { name: 'Dibujo a contrarreloj', icon: '🎨', color: '#69e1ef', min: 2, tag: 'DIBUJO', description: 'Dibuja, lanza tus intentos y acierta antes que nadie.', rules: 'El dibujante puede escribir su propia palabra o frase. El resto intenta acertarla en el chat. La rapidez premia al que adivina y cada acierto suma para quien dibuja.' },
  prefieres: { name: '¿Qué prefieres?', icon: '⚡', color: '#ffcf62', min: 2, tag: 'DILEMAS', description: 'Dos opciones. Las dos escritas por alguien de la sala.', rules: 'Todos escriben sus dilemas, luego elegís entre las dos opciones sin ver los votos. El anfitrión puede activar mayoría, minoría o predicciones.' },
  probable: { name: '¿Quién es más probable que…?', icon: '👉', color: '#ffaac8', min: 3, tag: 'ENTRE AMIGOS', description: 'Pon a prueba lo bien que os conocéis.', rules: 'Escribid preguntas antes de empezar. Votad en secreto a la persona que mejor encaja y descubrid los resultados juntos.' },
  verdades: { name: 'Dos verdades y una mentira', icon: '🤥', color: '#95a8ff', min: 3, tag: 'FAROL', description: 'Dos historias son reales. Una te la estás inventando.', rules: 'Todos escriben dos verdades y una mentira a la vez. Puedes interrogarla antes de votar. Adivinar la mentira y conseguir engañar a otros da puntos.' },
  conexion: { name: 'Conexión mental', icon: '🧠', color: '#f99bec', min: 3, tag: 'COINCIDENCIAS', description: 'Escribe justo lo que escribiría tu grupo.', rules: 'Todos proponen preguntas abiertas a la vez y después intentan coincidir en la respuesta. Ganas 100 puntos por cada coincidencia.' },
  juicio: { name: 'El juicio absurdo', icon: '⚖️', color: '#ffb484', min: 4, tag: 'IMPROVISACIÓN', description: 'Un delito ridículo. Una defensa todavía más ridícula.', rules: 'Leed vuestro papel, seguid el turno de palabra y presentad pruebas. Cada intervención tiene un reloj. Después de las preguntas y los alegatos, el jurado vota culpable o inocente.' },
  bingo: { name:'Bingo de palabras', icon:'✦', color:'#ffc980', min:2, tag:'OBSERVACIÓN', description:'Escucha, verifica palabras y canta línea o bingo.', rules:'Escribe 15 palabras distintas. Cuando oigas una, pide al grupo que lo confirme. La primera línea vale 40 puntos y el bingo 60. Si votas Mentira en una palabra confirmada, pierdes 8 puntos. Puedes abstenerte con No sé. No hay reloj.' },

  uno: { name:'UNO · Última carta', icon:'🃏', color:'#ff967b', min:2, max:10, tag:'CARTAS', description:'Combina colores, juega cartas especiales y quédate sin ninguna.', rules:'Siete cartas por jugador. Juega por color, número o símbolo. Roba si no puedes o no quieres jugar; puedes jugar la carta robada. Salto, cambio de sentido, +2, comodín y +4. No se acumulan penalizaciones. Canta UNO antes de quedarte con una carta. Gana quien se quede sin cartas.' },
  frontera: { name:'Fronteras de Ámbar', icon:'⬢', color:'#eec986', min:2, max:6, tag:'ESTRATEGIA', description:'Conquista el mundo o las 50 provincias de España.', rules:'De 2 a 6 jugadores. Despliega tus tropas, ataca fronteras con dados y fortifica. Cada turno recibes al menos 3 tropas. Los continentes o comunidades autónomas completos aportan refuerzos adicionales. Conquista para robar cartas y canjea tríos. Gana quien conquiste el mundo. En duelo, basta con eliminar al rival. Puedes activar misiones secretas.' },

};
export const faces = ['👾','😼','🤖','🐸','🦊','👻','🐙','🐥','🦝','🐼','🦄','🐲','🌝','🛸','🦖','🤠','😎','🦦'];
export const colors = ['#d3baff','#bef077','#ffb3cb','#90e5f4','#ffd279','#ffa88f','#b4c3ff','#81e9bd'];
export const shapes = ['redonda','escudo','cuadrada','rombo'];
export const frames = ['normal','néon','estrella'];
export const celebrations = ['salto','giro','destello'];
export const categories = ['General','Planes','Aventuras','Talentos','Costumbres'];
export const accessories = ['✨','👑','🎧','🎀','🧢','🌟','🕶️','🍀'];
export const settings = {
  rounds: ['Rondas o partidas', 3, 1, 16],
  write: ['Escribir (s)', 35, 10, 180],
  answer: ['Responder (s)', 30, 8, 120],
  debate: ['Debate antes de votar', true],
  vote: ['Votar (s)', 20, 8, 120],
  reveal: ['Resultados (s)', 9, 4, 45],
  multiplier: ['Multiplicador', 1, 1, 5],
  questions: ['Preguntas por persona', 2, 1, 3],
  limit: ['Límite de preguntas (0 = todas)', 0, 0, 48],
  rotation: ['Orden de turnos', 'orden', ['orden','azar']],
  scoring: ['Modo de puntuación', 'mayoría', ['social','mayoría','minoría','predicción']],
  anonymous: ['Votos anónimos', false],
  author: ['Revelar autor', false],
  selfVote: ['Permitir votarse', true],
  tie: ['Desempate', 'azar', ['azar','repetir']],
  masking: ['Letras de pista', 14, 0, 45],
  filter: ['Bloquear frases reveladoras', true],
  strikes: ['Avisos para silenciar (0 = desactivado)', 3, 0, 8],
  impostors: ['Número de impostores', 1, 1, 6],
  clueTurns: ['Turnos de pistas', 1, 1, 4],
  clueWords: ['Máximo de palabras por pista', 3, 1, 12],
  lastGuess: ['Última oportunidad', 'victoria', ['desactivada','victoria','puntos']],
  wordDifficulty: ['Dificultad de palabras', 'mixta', ['fácil','mixta','difícil']],
  category: ['Tema de palabras', 'todos', ['todos','animales','objetos','lugares','comida','acciones']],
  customWords: ['Palabras propias (separadas por comas)', ''],
  frontierMapMode: ['Mapa de campaña','mundo',['mundo','españa']],
  frontierGoal: ['Objetivo de la campaña','dominio',['dominio','misiones']],
  wordMode: ['Origen de las palabras','personalizada',['personalizada','aleatorias','jugadores']],
  wordCount: ['Palabras por persona (0 = automático)',0,0,8],
  drawTime: ['Tiempo de dibujo (s)', 70, 15, 180],
  hints: ['Intervalo de pistas (0 = sin pistas)', 18, 0, 60],
  closeGuess: ['Avisar cuando se acercan', true],
  drawTools: ['Herramientas avanzadas', true],
  simultaneous: ['Preparar verdades a la vez', false],
  pairing: ['Parejas', 'individual', ['individual','fijas','rotativas']],
  match: ['Coincidencias', 'flexible', ['exacta','flexible']],
  matchVote: ['Votar equivalencias dudosas', true],
  unanimous: ['Bonificación por unanimidad', true],
  caseMode: ['Motivos del juicio', 'mixto', ['aleatorio','personalizado','mixto']],
  caseWriter: ['Quién escribe el caso', 'juez', ['juez','anfitrión','azar']],
  humanJudge: ['Juez humano si hay 5 personas', true],
  witnesses: ['Testigos si hay 7 personas', true],
  judgeTie: ['El juez desempata', true],
  freeTrial: ['Debate libre', false],
  prediction: ['Predicción del jurado', true],
  awards: ['Premios de interpretación', true],
  socialTrial: ['Juicio sin puntos', false],
};
export const gameSettings = {
  bingo: [],
  frontera: ['frontierMapMode','frontierGoal'],
  uno: [],
  media: ['rounds','multiplier'],
  infiltrado: ['rounds','debate','masking','filter','strikes','tie','multiplier'],
  impostor: ['rounds','impostors','clueTurns','clueWords','wordDifficulty','category','customWords','debate','lastGuess','tie','multiplier'],
  dibujo: ['wordMode','wordCount','rounds','drawTime','hints','wordDifficulty','category','customWords','closeGuess','drawTools','multiplier'],
  prefieres: ['questions','limit','debate','anonymous','author','scoring','multiplier'],
  probable: ['questions','limit','debate','anonymous','author','selfVote','scoring','multiplier'],
  verdades: ['rounds','debate','anonymous','multiplier'],
  conexion: ['rounds','pairing','match','matchVote','unanimous','multiplier'],
  juicio: ['rounds','caseMode','humanJudge','witnesses','judgeTie','prediction','awards','socialTrial','multiplier']
};
const defaultRounds = { infiltrado:1,impostor:1,dibujo:1,verdades:1,juicio:2 };
export const defaults = id => Object.fromEntries(gameSettings[id].map(key => [key, key === 'rounds' ? defaultRounds[id] ?? settings[key][1] : settings[key][1]]));

export const minimumPlayers = (id,cfg) => id === 'dibujo' && cfg?.wordMode === 'jugadores' ? 3 : id === 'impostor' ? Math.max(3,2 * (cfg?.impostors ?? 1) + 1) : games[id].min;

export const maximumPlayers = id => games[id].max ?? 16;
