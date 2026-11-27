import Navbar from "@/components/landing/Navbar";
import Hero from "@/components/landing/Hero";
import Features from "@/components/landing/Features";
import ProductDemo from "@/components/landing/ProductDemo";
import Productivity from "@/components/landing/Productivity";
import BentoGrid from "@/components/landing/BentoGrid";
import Workflow from "@/components/landing/Workflow";
import Security from "@/components/landing/Security";
import Footer from "@/components/landing/Footer";

export default function Home() {
  return (
    <main>
      <Navbar />

      <Hero />

      <ProductDemo />

      <Features />

      <Productivity />

      <BentoGrid />

      <Workflow />

      <Security />

      <Footer />
    </main>
  );
}
