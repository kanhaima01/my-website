// ===== 导航栏滚动效果 =====
const header = document.getElementById('header');
const navLinks = document.querySelectorAll('.nav-link');
const sections = document.querySelectorAll('section[id]');

window.addEventListener('scroll', () => {
    // 添加/移除 scrolled 类
    header.classList.toggle('scrolled', window.scrollY > 60);

    // 高亮当前 section 的导航链接
    const scrollY = window.scrollY + 120;
    sections.forEach(section => {
        const top = section.offsetTop;
        const height = section.offsetHeight;
        const id = section.getAttribute('id');
        if (scrollY >= top && scrollY < top + height) {
            navLinks.forEach(link => {
                link.classList.toggle('active', link.getAttribute('href') === '#' + id);
            });
        }
    });
});

// ===== 移动端菜单 =====
const mobileToggle = document.getElementById('mobileToggle');
const nav = document.getElementById('nav');

mobileToggle.addEventListener('click', () => {
    nav.classList.toggle('open');
    mobileToggle.classList.toggle('open');
});

// 点击导航链接后关闭菜单
navLinks.forEach(link => {
    link.addEventListener('click', () => {
        nav.classList.remove('open');
        mobileToggle.classList.remove('open');
    });
});

// ===== 数字动画 =====
function animateNumbers() {
    const stats = document.querySelectorAll('.stat-number[data-target]');
    stats.forEach(stat => {
        const target = parseInt(stat.dataset.target);
        const duration = 2000;
        const step = target / (duration / 16);
        let current = 0;

        const timer = setInterval(() => {
            current += step;
            if (current >= target) {
                current = target;
                clearInterval(timer);
            }
            stat.textContent = Math.floor(current);
        }, 16);
    });
}

// ===== 滚动动画 (Intersection Observer) =====
function initScrollAnimations() {
    // 为需要动画的元素添加 fade-up 类
    const animElements = document.querySelectorAll(
        '.service-card, .advantage-item, .industry-card, .process-step, ' +
        '.about-feature, .contact-item, .about-content, .about-visual, ' +
        '.contact-form-wrapper, .section-header'
    );
    animElements.forEach((el, i) => {
        el.classList.add('fade-up');
        // 同一组的元素添加延迟
        const parent = el.parentElement;
        const siblings = parent.querySelectorAll('.fade-up');
        const index = Array.from(siblings).indexOf(el);
        el.style.transitionDelay = `${index * 0.08}s`;
    });

    const observer = new IntersectionObserver(
        (entries) => {
            entries.forEach(entry => {
                if (entry.isIntersecting) {
                    entry.target.classList.add('visible');
                }
            });
        },
        { threshold: 0.1, rootMargin: '0px 0px -40px 0px' }
    );

    document.querySelectorAll('.fade-up').forEach(el => observer.observe(el));

    // 数字动画触发
    const heroStats = document.querySelector('.hero-stats');
    if (heroStats) {
        const numObserver = new IntersectionObserver(
            (entries) => {
                if (entries[0].isIntersecting) {
                    animateNumbers();
                    numObserver.disconnect();
                }
            },
            { threshold: 0.5 }
        );
        numObserver.observe(heroStats);
    }
}

// ===== 表单提交 =====
const contactForm = document.getElementById('contactForm');
if (contactForm) {
    contactForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const btn = contactForm.querySelector('button[type="submit"]');
        const originalText = btn.textContent;
        btn.textContent = '提交成功！';
        btn.style.background = '#10b981';
        btn.disabled = true;

        setTimeout(() => {
            btn.textContent = originalText;
            btn.style.background = '';
            btn.disabled = false;
            contactForm.reset();
        }, 3000);
    });
}

// ===== 平滑滚动 (兼容性增强) =====
document.querySelectorAll('a[href^="#"]').forEach(anchor => {
    anchor.addEventListener('click', function (e) {
        e.preventDefault();
        const target = document.querySelector(this.getAttribute('href'));
        if (target) {
            const offset = 80;
            const top = target.getBoundingClientRect().top + window.scrollY - offset;
            window.scrollTo({ top, behavior: 'smooth' });
        }
    });
});

// ===== 初始化 =====
document.addEventListener('DOMContentLoaded', initScrollAnimations);
