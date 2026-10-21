        let cmeRenderer, cmeScene, cmeCamera;
        let cmeAnimId = null;
        let cmeStartTime = 0;
        const cmeDuration = 18.0; // sped up slightly for web
        let cmePhase = -1;
        let cmeHasPlayed = false;

        const CME_PHASES = [
            { name: 'ACTIVE REGION ON THE SUN', start: 0, end: 0.167, label: 'CORONA' },
            { name: 'CME ERUPTION DETECTED', start: 0.167, end: 0.333, label: 'ERUPTION' },
            { name: 'CRUISING TO EARTH', start: 0.333, end: 0.583, label: 'TRANSIT' },
            { name: 'IMPACT ON THE MAGNETOSPHERE', start: 0.583, end: 0.75, label: 'IMPACT' },
            { name: 'AEGIS-IN CORRECTING', start: 0.75, end: 1.0, label: 'AEGIS' }
        ];

        function replayCMESimulation() {
            cmeStartTime = performance.now() / 1000;
            cmePhase = -1;
            cmeHasPlayed = false;
            if (typeof AegisAudio !== 'undefined') AegisAudio.playBlip(1200, 0.04);
            if (typeof resizeCMESimulation === 'function') resizeCMESimulation();
        }

        function jumpToCMEPhase(phaseIndex) {
            if (phaseIndex >= 0 && phaseIndex < CME_PHASES.length) {
                cmeStartTime = performance.now() / 1000 - CME_PHASES[phaseIndex].start * cmeDuration;
                cmePhase = -1;
                if (typeof AegisAudio !== 'undefined') AegisAudio.playBlip(1100, 0.03);
            }
        }

        const clamp01 = x => Math.max(0, Math.min(1, x));
        const sm = x => { x = clamp01(x); return x * x * (3 - 2 * x); };
        const mix = (a, b, k) => a + (b - a) * k;

        const cv = s => { const c = document.createElement('canvas'); c.width = c.height = s; return c; };
        function dotTex() {
            const c = cv(128), x = c.getContext('2d'), g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
            [[0, 1], [.2, .8], [.45, .35], [.7, .1], [1, 0]].forEach(([o, a]) => g.addColorStop(o, `rgba(255,255,255,${a})`));
            x.fillStyle = g; x.fillRect(0, 0, 128, 128); return new THREE.CanvasTexture(c);
        }
        function glow(color, size, op, dotMap) {
            const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: dotMap, color, transparent: true, opacity: op, blending: THREE.AdditiveBlending, depthWrite: false }));
            s.scale.set(size, size, 1); return s;
        }
        function coronaTex() {
            const c = cv(512), x = c.getContext('2d'), g = x.createRadialGradient(256, 256, 60, 256, 256, 256);
            g.addColorStop(0, 'rgba(255,200,120,.85)'); g.addColorStop(.25, 'rgba(255,140,50,.3)'); g.addColorStop(1, 'rgba(255,100,30,0)');
            x.fillStyle = g; x.fillRect(0, 0, 512, 512); x.globalCompositeOperation = 'lighter';
            for (let i = 0; i < 90; i++) {
                const a = Math.random() * 6.283, l = 80 + Math.random() * 170, ca = Math.cos(a), sa = Math.sin(a);
                const lg = x.createLinearGradient(256 + ca * 70, 256 + sa * 70, 256 + ca * (70 + l), 256 + sa * (70 + l));
                lg.addColorStop(0, 'rgba(255,190,110,.28)'); lg.addColorStop(1, 'rgba(255,120,40,0)');
                x.strokeStyle = lg; x.lineWidth = 1 + Math.random() * 3; x.beginPath();
                x.moveTo(256 + ca * 70, 256 + sa * 70); x.lineTo(256 + ca * (70 + l), 256 + sa * (70 + l)); x.stroke();
            }
            return new THREE.CanvasTexture(c);
        }
        function indiaMask() {
            const c = cv(1024), x = c.getContext('2d'); c.height = 512;
            x.fillStyle = '#000'; x.fillRect(0, 0, 1024, 512);
            const P = ([lo, la]) => [(lo + 180) / 360 * 1024, (90 - la) / 180 * 512];
            const pts = [[68.2,23.7],[70,20.8],[72.8,19],[73.5,16],[74.8,12.8],[76.3,9],[77.5,8.1],[78.2,8.9],[79.8,10.3],[80.3,13.3],[80,15.5],[82.3,17],[85,19.8],[87,21.5],[89,22],[88.5,24],[92,25],[94.5,27.5],[96.5,28],[95.5,29.5],[92,27.8],[89,28],[88.2,27.2],[84,28.5],[80.5,30.2],[78.7,32.5],[79,35.5],[76,35.8],[74.5,34.5],[74,32.5],[74.5,31],[71,27.5],[70,25]];
            x.filter = 'blur(1.2px)'; x.fillStyle = '#fff'; x.beginPath();
            pts.forEach((p, i) => { const q = P(p); i ? x.lineTo(q[0], q[1]) : x.moveTo(q[0], q[1]); });
            x.closePath(); x.fill();
            const sl = P([80.7, 7.6]); x.beginPath(); x.ellipse(sl[0], sl[1], 3, 5, 0, 0, 6.283); x.fill();
            const t = new THREE.CanvasTexture(c); return t;
        }

        const NOISE = `
        float h(vec3 p){p=fract(p*.3183099+.1);p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
        float vn(vec3 x){vec3 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);
        return mix(mix(mix(h(i),h(i+vec3(1,0,0)),f.x),mix(h(i+vec3(0,1,0)),h(i+vec3(1,1,0)),f.x),f.y),
        mix(mix(h(i+vec3(0,0,1)),h(i+vec3(1,0,1)),f.x),mix(h(i+vec3(0,1,1)),h(i+vec3(1,1,1)),f.x),f.y),f.z);}
        float fbm(vec3 p){float a=.5,s=0.;for(int i=0;i<5;i++){s+=a*vn(p);p=p*2.03+7.1;a*=.5;}return s;}`;
        
        const VERT_OBJ = `varying vec3 vP,vW,vWP,vN;
        void main(){vP=position;vW=normalize(mat3(modelMatrix)*normal);vN=normalize(normalMatrix*normal);
        vec4 w=modelMatrix*vec4(position,1.);vWP=w.xyz;gl_Position=projectionMatrix*viewMatrix*w;}`;
        
        const mat = (frag, uniforms, extra = {}) => new THREE.ShaderMaterial({ vertexShader: VERT_OBJ, fragmentShader: NOISE + frag, uniforms, ...extra });

        const CAM_PATH = [
            { t: 0, p: [-90, 28, 170], l: [-150, 2, 0] },
            { t: .167, p: [-96, 18, 105], l: [-132, 9, 4] },
            { t: .333, p: [-30, 38, 205], l: [-5, 0, 0] },
            { t: .583, p: [58, 26, 125], l: [92, 0, 0] },
            { t: .75, p: [96, 20, 88], l: [116, 0, 0] },
            { t: 1, p: [132, 13, 47], l: [120, 3, 0] }
        ];
        function camAt(t) {
            let i = 0; while (i < CAM_PATH.length - 2 && t > CAM_PATH[i + 1].t) i++;
            const a = CAM_PATH[i], b = CAM_PATH[i + 1], k = sm((t - a.t) / (b.t - a.t));
            const f = (u, v) => new THREE.Vector3(...u).lerp(new THREE.Vector3(...v), k);
            return { p: f(a.p, b.p), l: f(a.l, b.l) };
        }
        function frontAt(t) {
            if (t < .167) return 28;
            if (t < .333) return 28 + 60 * sm((t - .167) / .166);
            if (t < .583) return 88 + 152 * ((t - .333) / .25);
            return 240 + 90 * ((t - .583) / .417);
        }

        // --- Store updateable objects here ---
        let simT = { value: 0 };
        let sunU, cmeU, stormU, ionU;
        let cmeEarth, cmeLoops, cmeField, cmeBow, cmeMp, cmeFlash, cmeSun, cmeLinkMesh;
        let sats = [], links = [], stations = [];
        let wa, wb, tmpCol;
        let GREEN, AMBER, RED, CYAN;
        let holdYaw = 0, holdPitch = 0, drag = null;
        const NOSE0 = 40;

        function initCMESimulation() {
            if (typeof THREE === 'undefined') return;
            const container = document.getElementById('cme-sim-container');
            if (!container) return;
            const existingCanvas = container.querySelector('canvas');
            if (existingCanvas) existingCanvas.remove();

            const width = container.clientWidth || 800, height = container.clientHeight || 480;
            cmeScene = new THREE.Scene();
            cmeCamera = new THREE.PerspectiveCamera(48, width / height, 0.5, 3000);
            cmeRenderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
            cmeRenderer.setSize(width, height);
            const PR = Math.min(window.devicePixelRatio || 1, 2);
            cmeRenderer.setPixelRatio(PR);
            container.insertBefore(cmeRenderer.domElement, container.firstChild);

            const SUN = new THREE.Vector3(-160, 0, 0), EARTH = new THREE.Vector3(120, 0, 0);
            const RS = 30, R = 12;
            const ADD = THREE.AdditiveBlending;
            const DOT = dotTex();
            
            simT.value = 0;
            wa = new THREE.Vector3(); wb = new THREE.Vector3(); tmpCol = new THREE.Color();
            GREEN = new THREE.Color(0x3ddc84); AMBER = new THREE.Color(0xffb340); RED = new THREE.Color(0xff5555); CYAN = new THREE.Color(0x5fd4ff);
            stormU = { value: 0 }; ionU = { value: 0 };

            // Stars
            const n = 2000, pos = new Float32Array(n * 3), col = new Float32Array(n * 3), pal = [[1, 1, 1], [.8, .89, 1], [1, .93, .8]];
            for (let i = 0; i < n; i++) {
                const u = Math.random() * 2 - 1, a = Math.random() * 6.283, s = Math.sqrt(1 - u * u), b = .3 + Math.random() * .7, c = pal[i % 3];
                pos.set([900 * s * Math.cos(a), 900 * u, 900 * s * Math.sin(a)], i * 3); col.set([c[0] * b, c[1] * b, c[2] * b], i * 3);
            }
            const sg = new THREE.BufferGeometry();
            sg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); sg.setAttribute('color', new THREE.BufferAttribute(col, 3));
            cmeScene.add(new THREE.Points(sg, new THREE.PointsMaterial({ size: 2.2, map: DOT, vertexColors: true, transparent: true, opacity: 0.6, blending: ADD, depthWrite: false })));

            // Sun
            const AR = new THREE.Vector3(.93, .3, .2).normalize();
            sunU = { uT: simT, uFlare: { value: 0 }, uAR: { value: AR } };
            cmeSun = new THREE.Mesh(new THREE.SphereGeometry(RS, 64, 48), mat(`
            uniform float uT,uFlare;uniform vec3 uAR;
            void main(){
              vec3 p=normalize(vP);
              float g=fbm(p*6.+vec3(0.,uT*.05,0.)),g2=fbm(p*20.-uT*.08);
              float cells=smoothstep(.3,.8,g*.65+g2*.55);
              vec3 c=mix(vec3(.8,.22,.01),vec3(1.,.8,.38),cells);
              float spot=smoothstep(.58,.7,fbm(p*3.4+4.))*.55; spot=max(spot,smoothstep(.93,.99,dot(p,uAR))*.5);
              c*=1.-spot;
              float mu=clamp(vN.z,0.,1.); c*=.3+.7*pow(mu,.55);
              float fl=pow(max(dot(p,uAR),0.),45.); c+=vec3(1.,.9,.7)*uFlare*fl*3.5;
              gl_FragColor=vec4(c*1.2,1.);}`, sunU));
            cmeSun.position.copy(SUN); cmeScene.add(cmeSun);
            
            const co = new THREE.Sprite(new THREE.SpriteMaterial({ map: coronaTex(), transparent: true, blending: ADD, depthWrite: false, opacity: .9 }));
            co.scale.set(235, 235, 1); co.position.copy(SUN); cmeScene.add(co); cmeSun.userData.corona = co;
            const g1 = glow(0xff7a22, 300, .2, DOT), g2 = glow(0xffc070, 110, .45, DOT); g1.position.copy(SUN); g2.position.copy(SUN); cmeScene.add(g1, g2);
            
            cmeLoops = [];
            for (let k = 0; k < 3; k++) {
                const c = new THREE.CatmullRomCurve3([[-6, 0, 0], [-7.5, 6, 0], [-3.5, 11, 0], [3.5, 11, 0], [7.5, 6, 0], [6, 0, 0]].map(v => new THREE.Vector3(...v)));
                const m = new THREE.Mesh(new THREE.TubeGeometry(c, 48, .45 + k * .15, 8), new THREE.MeshBasicMaterial({ color: k ? 0xff9a4a : 0xffd9a0, transparent: true, opacity: 0, blending: ADD, depthWrite: false }));
                m.position.copy(SUN).add(AR.clone().multiplyScalar(RS - 1));
                m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), AR);
                m.rotateY(k * .5 - .5); cmeScene.add(m); cmeLoops.push(m);
            }

            // GPU Particles
            const PT_FRAG = `uniform sampler2D uMap;varying vec3 vC;varying float vA;
            void main(){float a=texture2D(uMap,gl_PointCoord).a*vA;gl_FragColor=vec4(vC,a);}`;
            const particles = (pn, dirFn, vert, unifs) => {
                const g = new THREE.BufferGeometry(), dir = new Float32Array(pn * 3), r = new Float32Array(pn * 2);
                for (let i = 0; i < pn; i++) { dirFn(i).toArray(dir, i * 3); r[i * 2] = Math.random(); r[i * 2 + 1] = Math.random(); }
                g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pn * 3), 3));
                g.setAttribute('aDir', new THREE.BufferAttribute(dir, 3)); g.setAttribute('aR', new THREE.BufferAttribute(r, 2));
                const p = new THREE.Points(g, new THREE.ShaderMaterial({ vertexShader: vert, fragmentShader: PT_FRAG, uniforms: { uMap: { value: DOT }, uSun: { value: SUN }, uPix: { value: PR }, uT: simT, ...unifs }, transparent: true, blending: ADD, depthWrite: false }));
                p.frustumCulled = false; cmeScene.add(p); return p;
            };
            const HA = Math.tan(0.36);
            cmeU = { uFront: { value: 0 }, uFade: { value: 0 }, uNose: { value: NOSE0 }, uEarth: { value: EARTH } };
            particles(12000, () => {
                const rim = Math.random() < .6, rr = rim ? .88 + .12 * Math.random() : Math.sqrt(Math.random()) * .88, th = Math.random() * 6.283;
                return new THREE.Vector3(1, HA * rr * Math.cos(th), HA * rr * Math.sin(th)).normalize();
            }, `attribute vec3 aDir;attribute vec2 aR;uniform vec3 uSun,uEarth;uniform float uFront,uFade,uPix,uNose,uT;varying vec3 vC;varying float vA;
            void main(){
              float d=uFront-pow(aR.x,1.6)*(24.+uFront*.3);
              vec3 p=uSun+aDir*d;
              p+=vec3(sin(aR.y*41.+uT*.8),cos(aR.y*29.+uT*.6),sin(aR.y*17.-uT*.7))*(1.+d*.025);
              vec3 q=p-uEarth;float rho=length(q.yz);float xs=-uNose+rho*rho/(uNose*1.1);
              if(rho<62.&&q.x>xs){q.x=xs-aR.y*4.;q.yz*=1.+aR.x*.12;p=uEarth+q;}
              vec4 mv=viewMatrix*vec4(p,1.);gl_Position=projectionMatrix*mv;
              gl_PointSize=(2.4+aR.y*3.5)*uPix*260./-mv.z;
              vC=mix(vec3(1.,.95,.8),vec3(1.,.28,.08),pow(aR.x,.7));
              vA=uFade*step(31.,d)*(1.-aR.x*.55)*(.6+.4*aR.y);}`, cmeU);
            particles(1600, () => { const a = Math.random() * 6.283, y = (Math.random() - .5) * .7, s = Math.sqrt(1 - y * y); return new THREE.Vector3(s * Math.cos(a), y, s * Math.sin(a)); },
              `attribute vec3 aDir;attribute vec2 aR;uniform vec3 uSun;uniform float uPix,uT;varying vec3 vC;varying float vA;
            void main(){float d=30.+mod(aR.x*330.+uT*(10.+aR.y*14.),330.);vec4 mv=viewMatrix*vec4(uSun+aDir*d,1.);
              gl_Position=projectionMatrix*mv;gl_PointSize=1.7*uPix*260./-mv.z;vC=vec3(.6,.75,1.);
              vA=.3*smoothstep(30.,70.,d)*(1.-smoothstep(250.,330.,d))*(.4+.6*aR.y);}`, {});

            // Earth System
            cmeEarth = new THREE.Group(); cmeEarth.position.copy(EARTH); cmeEarth.rotation.x = .3; cmeScene.add(cmeEarth);
            const SUNDIR = { value: new THREE.Vector3(-1, 0, 0) };
            const sphV = (lat, lon, r) => { lat *= Math.PI / 180; lon *= Math.PI / 180; return new THREE.Vector3(r * Math.cos(lat) * Math.cos(lon), r * Math.sin(lat), -r * Math.cos(lat) * Math.sin(lon)); };
            const INDIA = sphV(22, 79, 1);
            
            const earthMesh = new THREE.Mesh(new THREE.SphereGeometry(R, 64, 48), mat(`
            uniform sampler2D uMask;uniform vec3 uIndia,uSun;uniform float uT;
            void main(){
              vec3 p=normalize(vP),N=normalize(vW),L=normalize(uSun),V=normalize(cameraPosition-vWP);
              float lon=atan(-p.z,p.x),lat=asin(p.y);
              float m=texture2D(uMask,vec2(lon/6.2831853+.5,lat/3.14159265+.5)).r;
              float n=fbm(p*2.2+3.);
              float land=max(smoothstep(.54,.57,n)*(1.-smoothstep(.78,.9,dot(p,uIndia))),m);
              float elev=fbm(p*9.)*.8+n*.4;
              vec3 ocean=mix(vec3(.01,.05,.15),vec3(.02,.17,.34),fbm(p*5.));
              vec3 lc=mix(vec3(.1,.28,.09),vec3(.56,.46,.28),smoothstep(.45,.8,elev));
              vec3 alb=mix(ocean,lc,land);alb=mix(alb,vec3(.9,.95,1.),smoothstep(.8,.92,abs(p.y)));
              float cloud=smoothstep(.5,.78,fbm(p*4.+vec3(uT*.012,0.,0.)));
              alb=mix(alb,vec3(1.),cloud*.75);
              float d=dot(N,L),day=smoothstep(-.12,.2,d);
              vec3 col=alb*(max(d,0.)*1.2+.025);
              col+=(1.-land)*(1.-cloud)*pow(max(dot(N,normalize(L+V)),0.),90.)*.55*day;
              float city=(land*pow(fbm(p*40.),2.4)*2.4+m*pow(fbm(p*70.+5.),1.5)*2.2)*(1.-cloud*.8);
              col+=vec3(1.,.72,.38)*city*(1.-day);
              col+=vec3(.7,.28,.1)*pow(1.-abs(d),10.)*.12*day;
              gl_FragColor=vec4(col,1.);}`, { uMask: { value: indiaMask() }, uIndia: { value: INDIA }, uSun: SUNDIR, uT: simT }));
            cmeEarth.add(earthMesh);
            
            const atm = (r, back, color) => {
              const m = mat(`uniform vec3 uSun,uC;uniform float uB,uS;
              void main(){vec3 N=normalize(vW),V=normalize(cameraPosition-vWP);float c=abs(dot(N,V));
              float rim=uB>.5?pow(c,2.6)*.9:pow(1.-c,3.)*.9;
              float lit=.18+.82*smoothstep(-.35,.45,dot(N,normalize(uSun)));
              vec3 col=mix(uC,vec3(1.,.4,.35),uS*.45);gl_FragColor=vec4(col,rim*lit);}`, { uSun: SUNDIR, uC: { value: new THREE.Color(color) }, uB: { value: back ? 1 : 0 }, uS: stormU }, { transparent: true, blending: ADD, depthWrite: false, side: back ? THREE.BackSide : THREE.FrontSide });
              return new THREE.Mesh(new THREE.SphereGeometry(r, 48, 32), m);
            };
            cmeEarth.add(atm(R * 1.16, true, 0x4aa8ff), atm(R * 1.025, false, 0x7ac4ff));
            
            // Aurora
            cmeEarth.add(new THREE.Mesh(new THREE.SphereGeometry(R * 1.02, 64, 48), mat(`
            uniform vec3 uSun;uniform float uT,uS;
            void main(){
              vec3 p=normalize(vP),N=normalize(vW);float lat=asin(p.y),lon=atan(p.z,p.x);
              float l0=radians(mix(69.,50.,uS)),band=exp(-pow((abs(lat)-l0)/mix(.05,.09,uS),2.));
              float cur=.4+fbm(vec3(lon*7.,lat*22.,uT*.45)),ray=pow(vn(vec3(lon*70.,lat*6.,uT*.8)),2.)*1.4+.35;
              float night=1.-smoothstep(-.15,.3,dot(N,normalize(uSun)));
              vec3 c=mix(vec3(.15,1.,.5),vec3(.8,.2,.7),smoothstep(.5,1.,uS)*step(0.,-sign(lat))*.0+smoothstep(.0,.2,abs(lat)-l0)*.8);
              float I=band*cur*ray*(.25+.75*night)*uS*1.8;gl_FragColor=vec4(c,I);}`, { uSun: SUNDIR, uT: simT, uS: stormU }, { transparent: true, blending: ADD, depthWrite: false })));
            
            // Ionosphere TEC
            earthMesh.add(new THREE.Mesh(new THREE.SphereGeometry(R * 1.055, 64, 48), mat(`
            uniform float uT,uI;
            void main(){
              vec3 p=normalize(vP);float lat=degrees(asin(p.y)),lon=degrees(atan(-p.z,p.x));
              float eia=exp(-pow((lat-14.)/6.,2.))+.85*exp(-pow((lat-28.)/5.,2.))+.35*exp(-pow((lat-4.)/5.,2.));
              float I=eia*exp(-pow((lon-80.)/24.,2.))*(.35+1.1*fbm(vec3(lon*.22,lat*.22,uT*.35)))*uI;
              vec3 c=mix(vec3(.1,.8,1.),vec3(1.,.85,.2),smoothstep(.3,.7,I));c=mix(c,vec3(1.,.2,.15),smoothstep(.75,1.2,I));
              float sp=step(.9,vn(p*90.+floor(uT*6.)))*I;
              gl_FragColor=vec4(c+sp,clamp(I*.55+sp*.6,0.,.85));}`, { uT: simT, uI: ionU }, { transparent: true, blending: ADD, depthWrite: false })));

            // Magnetosphere
            cmeField = new THREE.Group(); cmeEarth.add(cmeField);
            const pts = [];
            [2.2, 3, 4, 5.2, 6.5].forEach(L => { for (let k = 0; k < 10; k++) {
              const ph = k / 10 * 6.283, lim = Math.acos(Math.sqrt(1.2 / L)); let prev = null;
              for (let i = 0; i <= 40; i++) {
                const la = -lim + 2 * lim * i / 40, r = R * L * Math.cos(la) ** 2, v = new THREE.Vector3(r * Math.cos(la) * Math.cos(ph), r * Math.sin(la), r * Math.cos(la) * Math.sin(ph));
                if (prev) pts.push(prev, v); prev = v;
              } } });
            cmeField.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0x6aa8ff, transparent: true, opacity: .0, blending: ADD, depthWrite: false })));
            
            const paraboloid = (color) => {
              const prof = []; for (let i = 0; i <= 40; i++) { const rho = i / 40 * 2.2; prof.push(new THREE.Vector2(rho, -1 + rho * rho / 1.1)); }
              const g = new THREE.LatheGeometry(prof, 64); g.rotateZ(-Math.PI / 2);
              return new THREE.Mesh(g, new THREE.ShaderMaterial({ vertexShader: `varying vec2 vUv;varying vec3 vN;void main(){vUv=uv;vN=normalize(normalMatrix*normal);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
                fragmentShader: `uniform vec3 uC;uniform float uO;varying vec2 vUv;varying vec3 vN;
                void main(){float gr=max(smoothstep(.94,1.,abs(sin(vUv.x*3.14159*18.))),smoothstep(.94,1.,abs(sin(vUv.y*3.14159*22.))));
                float rim=1.-abs(vN.z);gl_FragColor=vec4(uC,uO*(.05+gr*.45+rim*.35)*(1.-vUv.y*.7));}`,
                uniforms: { uC: { value: new THREE.Color(color) }, uO: { value: 0 } }, transparent: true, blending: ADD, depthWrite: false, side: THREE.DoubleSide }));
            };
            cmeBow = paraboloid(0x9b6bff); cmeMp = paraboloid(0x39e0ff); cmeEarth.add(cmeBow, cmeMp);
            cmeFlash = glow(0xbfefff, 60, 0, DOT); cmeEarth.add(cmeFlash);

            // NavIC Satellites & Stations
            stations = [['LKO', 26.85, 80.9], ['HYD', 17.4, 78.5], ['BLR', 12.9, 77.6], ['PBL', 11.6, 92.7]].map(([n, la, lo]) => {
                const m = new THREE.Mesh(new THREE.SphereGeometry(.35, 12, 12), new THREE.MeshBasicMaterial({ color: 0x9fffd0 }));
                m.position.copy(sphV(la, lo, R * 1.01)); earthMesh.add(m);
                const b = glow(0x7dffc0, 3.2, .8, DOT); b.position.copy(m.position); earthMesh.add(b); return m;
            });
            sats = [[0, 32.5, 0], [0, 83, 0], [0, 129.5, 0], [1, 55, 29], [1, 111, 29]].map(([igso, lo, amp], i) => {
                const s = glow(0xffffff, 4.2, 1, DOT); s.userData = { igso, lo, amp, ph: i * 1.7 }; earthMesh.add(s); return s;
            });
            links = []; sats.forEach((s, i) => [i % 4, (i + 1) % 4].forEach(j => links.push([s, stations[j]])));
            const lg = new THREE.BufferGeometry();
            lg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(links.length * 6), 3));
            lg.setAttribute('color', new THREE.BufferAttribute(new Float32Array(links.length * 6), 3));
            cmeLinkMesh = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0, blending: ADD, depthWrite: false }));
            cmeLinkMesh.frustumCulled = false; cmeScene.add(cmeLinkMesh);

            // Drag controls
            container.addEventListener('pointerdown', e => { drag = [e.clientX, e.clientY]; container.setPointerCapture(e.pointerId); });
            container.addEventListener('pointermove', e => { if (!drag) return; holdYaw -= (e.clientX - drag[0]) * .005; holdPitch = Math.max(-.6, Math.min(.6, holdPitch + (e.clientY - drag[1]) * .003)); drag = [e.clientX, e.clientY]; });
            ['pointerup', 'pointercancel'].forEach(n => container.addEventListener(n, () => drag = null));
            const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
            cmeStartTime = performance.now() / 1000;
            let lastUpdate = cmeStartTime, globalSpin = 0;

            // HUD Elements mapping
            const timelineEl = document.getElementById('cme-timeline');
            if (timelineEl) {
                timelineEl.addEventListener('click', (e) => {
                    const rect = timelineEl.getBoundingClientRect();
                    const frac = (e.clientX - rect.left) / rect.width;
                    cmeStartTime = performance.now() / 1000 - frac * cmeDuration;
                    cmePhase = -1;
                    if (typeof AegisAudio !== 'undefined') AegisAudio.playBlip(1100, 0.03);
                });
            }

            function animate() {
                cmeAnimId = requestAnimationFrame(animate);
                if (typeof currentSlide !== 'undefined' && currentSlide !== 8) return; // scroll optimize

                const now = performance.now() / 1000, dt = Math.min((now - lastUpdate), 0.1);
                lastUpdate = now;
                simT.value += dt; globalSpin += dt;
                if (!drag) { holdYaw *= 0.985; holdPitch *= 0.985; }

                const elapsed = now - cmeStartTime;
                const t = clamp01(elapsed / cmeDuration);

                const fillEl = document.getElementById('cme-timeline-fill');
                if (fillEl) fillEl.style.width = (t * 100) + '%';

                let newPhase = -1;
                for (let i = 0; i < CME_PHASES.length; i++) {
                    if (t >= CME_PHASES[i].start && t < CME_PHASES[i].end) { newPhase = i; break; }
                }
                if (t >= 1.0) newPhase = 4;

                if (newPhase !== cmePhase) {
                    cmePhase = newPhase;
                    const labelEl = document.getElementById('cme-phase-label');
                    if (labelEl && cmePhase >= 0) labelEl.textContent = CME_PHASES[cmePhase].name;
                    document.querySelectorAll('.cme-tl-phase').forEach((el, idx) => {
                        el.classList.toggle('active', idx === cmePhase);
                    });
                    if (typeof AegisAudio !== 'undefined' && cmePhase >= 0) {
                        AegisAudio.playBlip(900 + cmePhase * 120, 0.035);
                        if (cmePhase === 3) AegisAudio.playAlertChime('CRITICAL');
                    }
                }

                const ion = sm((t - .6) / .15), storm = sm((t - .58) / .14), aegis = sm((t - .75) / .1);
                const front = frontAt(t), compress = storm * .22;
                stormU.value = storm; ionU.value = ion;

                const c = camAt(t), off = c.p.clone().sub(c.l);
                off.applyAxisAngle(new THREE.Vector3(0, 1, 0), holdYaw); off.y += holdPitch * off.length() * .6;
                cmeCamera.position.copy(c.l).add(off); cmeCamera.lookAt(c.l);

                sunU.uFlare.value = Math.exp(-(((t - .2) / .04) ** 2));
                if (!prefersReduced) cmeSun.userData.corona.material.rotation += .0003;
                const ls = sm((t - .1) / .22), lo = sm((t - .08) / .06) * (1 - sm((t - .3) / .08));
                cmeLoops.forEach((m, i) => { m.scale.setScalar(.6 + ls * (1.8 + i * .4)); m.material.opacity = .85 * lo; });

                cmeU.uFront.value = front; cmeU.uFade.value = t < .167 ? 0 : sm((t - .167) / .04) * (1 - .6 * sm((t - .75) / .25));
                cmeU.uNose.value = NOSE0 * (1 - compress);

                const settle = sm((t - .55) / .4);
                cmeEarth.rotation.y = 3.59 + (1 - settle) * 5 + (t >= 1 ? globalSpin * 0 : 0);
                cmeBow.scale.setScalar(NOSE0 * (1 - compress)); cmeMp.scale.setScalar(NOSE0 * .68 * (1 - compress * 1.3));
                cmeBow.material.uniforms.uO.value = sm((t - .5) / .08) * .9; cmeMp.material.uniforms.uO.value = sm((t - .5) / .08) * .7;
                cmeField.scale.x = 1 - compress * 1.1; cmeField.children[0].material.opacity = .28 * sm((t - .5) / .1);
                const boom = Math.exp(-Math.max(0, t - .583) * 40) * (t >= .583 ? 1 : 0);
                cmeFlash.position.set(-NOSE0 * (1 - compress), 0, 0); cmeFlash.material.opacity = boom * .9; cmeFlash.scale.setScalar(30 + boom * 90);

                sats.forEach(s => { const d = s.userData; if (d.igso) { const a = globalSpin * .5 + d.ph; s.position.copy(sphV(d.amp * Math.sin(a), d.lo + 21 * Math.sin(2 * a), R * 3.1)); } else s.position.copy(sphV(0, d.lo, R * 3.1)); });
                const pos = lg.attributes.position.array, col = lg.attributes.color.array;
                links.forEach((link, i) => {
                    link[0].getWorldPosition(wa); link[1].getWorldPosition(wb); wa.toArray(pos, i * 6); wb.toArray(pos, i * 6 + 3);
                    const q = 1 - ion * (.5 + .5 * Math.sin(simT.value * 2.1 + i * 2.3)) * mix(1, .4, aegis);
                    tmpCol.copy(q > .66 ? GREEN : q > .33 ? AMBER : RED); if (q <= .33 && Math.sin(simT.value * 17 + i * 5) > .2) tmpCol.multiplyScalar(.35);
                    tmpCol.lerp(CYAN, aegis * .55); tmpCol.toArray(col, i * 6); tmpCol.toArray(col, i * 6 + 3);
                });
                lg.attributes.position.needsUpdate = lg.attributes.color.needsUpdate = true;
                cmeLinkMesh.material.opacity = .9 * sm((t - .52) / .08);

                // HUD updates dynamically
                const hud = document.getElementById('cme-overlay-hud');
                if (hud) {
                    const raw = (1.2 + 27 * ion).toFixed(1);
                    const fixed = mix(parseFloat(raw), 3.6, aegis).toFixed(1);
                    const kpValue = (2 + 7 * storm).toFixed(1);
                    const rawColor = raw > 12 ? '#FF5555' : raw > 4 ? '#FFB800' : '#3DDC84';
                    const fixColor = fixed > 12 ? '#FF5555' : fixed > 6 ? '#FFB800' : '#5FD4FF';
                    hud.innerHTML = `
                    <div style="display:flex; justify-content:space-between; width: 340px; border-bottom:1px solid rgba(255,255,255,0.1); padding-bottom:4px; margin-bottom:4px;">
                        <span style="color:#A39B8B">CME Speed</span> <strong style="color:#E1D9C1">${Math.round(420 + 1880 * sm((t - .167) / .1) - 700 * sm((t - .72) / .28))} km/s</strong>
                    </div>
                    <div style="display:flex; justify-content:space-between; width: 340px; border-bottom:1px solid rgba(255,255,255,0.1); padding-bottom:4px; margin-bottom:4px;">
                        <span style="color:#A39B8B">Geomagnetic (Kp)</span> <strong style="color:#E1D9C1">Kp ${kpValue}</strong>
                    </div>
                    <div style="display:flex; justify-content:space-between; width: 340px; border-bottom:1px solid rgba(255,255,255,0.1); padding-bottom:4px; margin-bottom:4px;">
                        <span style="color:#A39B8B">TEC Anomaly (India)</span> <strong style="color:#E1D9C1">+${Math.round(90 * ion)} TECU</strong>
                    </div>
                    <div style="display:flex; justify-content:space-between; width: 340px; border-bottom:1px solid rgba(255,255,255,0.1); padding-bottom:4px; margin-bottom:4px;">
                        <span style="color:#A39B8B">NavIC Pos Error (Raw)</span> <strong style="color:${rawColor}">${raw} m</strong>
                    </div>
                    <div style="display:flex; justify-content:space-between; width: 340px;">
                        <span style="color:#A39B8B">Error w/ AEGIS Correction</span> <strong style="color:${fixColor}">${fixed} m</strong>
                    </div>`;
                }

                cmeRenderer.render(cmeScene, cmeCamera);
            }

            animate();

            window.addEventListener('resize', resizeCMESimulation);
        }

        function resizeCMESimulation() {
            const cmeCont = document.getElementById('cme-sim-container');
            if (!cmeCont || !cmeRenderer || !cmeCamera) return;
            const w = cmeCont.clientWidth, h = cmeCont.clientHeight;
            if (w > 0 && h > 0) {
                cmeCamera.aspect = w / h;
                cmeCamera.updateProjectionMatrix();
                cmeRenderer.setSize(w, h);
            }
        }

