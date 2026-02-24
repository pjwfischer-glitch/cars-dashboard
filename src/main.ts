import '@angular/compiler'; // Deze regel is cruciaal voor JIT errors!
import { bootstrapApplication } from '@angular/platform-browser';
import { App } from './app/app'; // Zorg dat dit naar jouw app.ts verwijst
import { provideHttpClient } from '@angular/common/http';

bootstrapApplication(App, {
  providers: [
    provideHttpClient()
  ]
}).catch((err) => console.error(err));