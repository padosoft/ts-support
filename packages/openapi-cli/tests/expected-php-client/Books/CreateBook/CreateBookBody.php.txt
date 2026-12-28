<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Feature\Client\Library\Books\CreateBook;

use Padosoft\OpenApi\Data\Data;
use Padosoft\OpenApi\Data\ListOf;
use Padosoft\OpenApi\Data\MapOf;
use Padosoft\OpenApi\Data\Missing;
use Padosoft\OpenApi\Data\Wire;
use Padosoft\OpenApi\Tests\Feature\Client\Library\Schemas\Author;

final readonly class CreateBookBody implements Data
{
    /**
     * @param  list<Author>  $authors
     * @param  list<string>|Missing  $tags
     * @param  array<string, string>|Missing  $labels
     */
    public function __construct(
        public string $title,
        public string $isbn,
        #[ListOf(Author::class)]
        public array $authors,
        public string|Missing|null $subtitle = Missing::Value,
        #[ListOf('string')]
        public array|Missing $tags = Missing::Value,
        #[Wire('published_on')]
        public string|Missing|null $publishedOn = Missing::Value,
        #[MapOf('string')]
        public array|Missing $labels = Missing::Value,
    ) {}
}
