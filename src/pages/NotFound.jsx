import { AlertCircle } from 'lucide-react';

export default function NotFound() {
  return (
    <main className="min-h-screen w-full flex items-center justify-center bg-gray-50">
      <div className="card w-full max-w-md mx-4 p-6">
        <div className="flex mb-4 gap-2">
          <AlertCircle className="h-8 w-8 text-red-500" />
          <h1 className="text-2xl font-bold text-gray-900">Page not found</h1>
        </div>
        <p className="mt-4 text-sm text-gray-600">This page doesn't exist or has moved.</p>
      </div>
    </main>
  );
}
